import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import {
  checkAnthropicRateLimit,
  isAnthropicConfigured,
  parseStrictJsonResponse,
  runClaudeMessage,
  sanitizeAnthropicError,
} from '@/lib/anthropic-server';
import { GEMINI_MODEL, getGeminiClient } from '@/lib/gemini-server';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  DAYS_OF_WEEK,
  DayOfWeek,
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  MealSlot,
  getDaysUntilExpiry,
} from '@/lib/types';

const VALID_DAYS = new Set<string>(DAYS_OF_WEEK.map((d) => d.id));
const VALID_SLOTS = new Set<string>(['desayuno', 'comida', 'cena']);

const REPLACE_MEAL_SYSTEM_PROMPT = `Eres Tomatito, ayudante de cocina casera en España.
Tu tarea es proponer UN ÚNICO plato alternativo para sustituir una comida concreta del menú semanal sin alterar el resto de la semana.

REGLAS OBLIGATORIAS:
1. Propón un plato casero diferente a todos los platos actuales de la semana y a los recientes del hogar.
2. Prioriza ingredientes que ya están en casa, especialmente los marcados como PRONTO_CADUCA.
3. Respeta ESTRICTAMENTE alergias, intolerancias y alimentos que no gustan.
4. En "missingIngredients" pon SOLO lo que NO está disponible en casa.
5. En "ingredients" lista cada ingrediente con su cantidad sencilla (ej. "Huevos · 4 unidades").
6. En "steps" redacta 3 o 4 pasos breves y claros en español de España.
7. Devuelve exclusivamente JSON válido según el esquema.`;

const REPLACE_MEAL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    dishName: { type: 'string' },
    prepTime: { type: 'string' },
    ingredients: { type: 'array', items: { type: 'string' } },
    missingIngredients: { type: 'array', items: { type: 'string' } },
    steps: { type: 'array', items: { type: 'string' } },
    imageCategory: { type: 'string', enum: ['carne', 'pescado', 'huevos', 'cuchara'] },
  },
  required: ['dishName', 'prepTime', 'ingredients', 'missingIngredients', 'steps', 'imageCategory'],
};

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  const rateLimit = checkAnthropicRateLimit(authResult.user.email);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: `Has enviado muchas consultas seguidas. Espera ${rateLimit.retryAfterSeconds ?? 15} segundos.`,
      },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
    if (!hhAuth.ok) {
      return hhAuth.response;
    }
    const dayOfWeek = typeof body.dayOfWeek === 'string' && VALID_DAYS.has(body.dayOfWeek)
      ? (body.dayOfWeek as DayOfWeek)
      : 'lunes';
    const slot = typeof body.slot === 'string' && VALID_SLOTS.has(body.slot)
      ? (body.slot as MealSlot)
      : 'comida';
    const currentDishName = typeof body.currentDishName === 'string' ? body.currentDishName.trim().slice(0, 120) : '';
    const customRequest = typeof body.customRequest === 'string' ? body.customRequest.trim().slice(0, 180) : '';
    const otherWeekDishes: string[] = Array.isArray(body.otherWeekDishes)
      ? body.otherWeekDishes.filter((d: unknown): d is string => typeof d === 'string').slice(0, 25)
      : [];
    const inventory: InventoryItem[] = Array.isArray(body.inventory) ? body.inventory : [];
    const meals: MealRecord[] = Array.isArray(body.meals) ? body.meals : [];
    const household: Partial<Household> = body.household || {};
    const memory: HouseholdMemory | null = body.memory || null;

    const peopleCount = Math.max(1, Math.min(20, household.peopleCount || 2));

    const usableFood = inventory
      .filter((item) => {
        if (item.group !== 'alimentacion' || item.quantity <= 0) return false;
        const days = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
        if (item.expiryType === 'caducidad' && days !== null && days < 0) return false;
        return true;
      })
      .slice(0, 100)
      .map((item) => {
        const days = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
        const soon =
          (item.expiryType === 'caducidad' && days !== null && days <= 4) ||
          (item.expiryType === 'consumo_preferente' && days !== null && days >= 0 && days <= 7);
        return `${item.name}|${item.quantity} ${item.unit}${soon ? '|PRONTO_CADUCA' : ''}`;
      });

    const recentDishes = meals
      .slice(0, 20)
      .map((m) => m.dishName)
      .filter(Boolean);

    const contextBlock = [
      `Personas: ${peopleCount}`,
      `Alergias (RESPETAR SIEMPRE): ${household.allergies || 'Ninguna'}`,
      `No gustan: ${[household.dislikedFoods, ...(memory?.dislikedDishes || [])].filter(Boolean).join(', ') || 'Ninguno'}`,
      `Favoritos: ${(memory?.favoriteDishes || []).join(', ') || 'Sin especificar'}`,
      `Estilo y tiempo: ${memory?.cookingStyle || household.dietaryPreferences || 'Cocina casera mediterránea'} · máx ${memory?.availableCookingMinutes || 40} min`,
      `ALIMENTOS EN CASA:`,
      usableFood.length > 0 ? usableFood.join('\n') : 'Inventario vacío',
      `PLATOS A NO REPETIR (semana actual y recientes): ${[currentDishName, ...otherWeekDishes, ...recentDishes].filter(Boolean).join('; ') || 'Ninguno'}`,
    ].join('\n');

    const userPrompt = [
      `Sustituye el plato «${currentDishName || 'actual'}» del ${dayOfWeek} (${slot}) para ${peopleCount} personas por una opción distinta y apetecible.`,
      customRequest ? `Preferencia concreta del usuario: ${customRequest}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    let rawJson = '';
    if (isAnthropicConfigured()) {
      rawJson = await runClaudeMessage({
        tier: 'standard',
        maxTokens: 1200,
        systemPrompt: REPLACE_MEAL_SYSTEM_PROMPT,
        cachedContext: contextBlock,
        messages: [{ role: 'user', content: userPrompt }],
        jsonSchema: REPLACE_MEAL_SCHEMA,
        route: '/api/ai/replace-meal',
        userScope: authResult.user.email,
      });
    } else {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `${REPLACE_MEAL_SYSTEM_PROMPT}\n\n${contextBlock}\n\n${userPrompt}`,
        config: {
          responseMimeType: 'application/json',
        },
      });
      rawJson = response.text ?? '{}';
    }

    const parsed = parseStrictJsonResponse<{
      dishName?: string;
      prepTime?: string;
      ingredients?: string[];
      missingIngredients?: string[];
      steps?: string[];
      imageCategory?: 'carne' | 'pescado' | 'huevos' | 'cuchara';
    }>(rawJson, {});

    if (!parsed.dishName) {
      return NextResponse.json(
        { error: 'No se pudo generar un plato alternativo. Inténtalo de nuevo.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      dishName: parsed.dishName.trim().slice(0, 120),
      prepTime: (parsed.prepTime || '30 min').trim().slice(0, 30),
      ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients.slice(0, 20) : [],
      missingIngredients: Array.isArray(parsed.missingIngredients)
        ? parsed.missingIngredients.slice(0, 15)
        : [],
      steps: Array.isArray(parsed.steps) ? parsed.steps.slice(0, 8) : [],
      imageCategory:
        parsed.imageCategory === 'carne' ||
        parsed.imageCategory === 'pescado' ||
        parsed.imageCategory === 'huevos' ||
        parsed.imageCategory === 'cuchara'
          ? parsed.imageCategory
          : 'cuchara',
    });
  } catch (error) {
    console.error('Error en /api/ai/replace-meal:', error);
    return NextResponse.json(
      { error: sanitizeAnthropicError(error, 'No se pudo cambiar este plato ahora mismo.') },
      { status: 500 }
    );
  }
}
