import { NextRequest, NextResponse } from 'next/server';
import { Type } from '@google/genai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import {
  buildCacheKey,
  checkAnthropicRateLimit,
  getCachedAiResponse,
  isAnthropicConfigured,
  parseStrictJsonResponse,
  runClaudeMessage,
  sanitizeAnthropicError,
  setCachedAiResponse,
} from '@/lib/anthropic-server';
import { getGeminiClient, GEMINI_MODEL } from '@/lib/gemini-server';
import {
  HEALTHY_NUTRITION_SYSTEM_RULES,
  groupMenuMissingIngredients,
  recipeContainsAllergen,
} from '@/lib/nutrition-engine';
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

const VALID_SLOTS = new Set<MealSlot>(['desayuno', 'comida', 'cena']);

const WEEKLY_PLAN_SYSTEM_PROMPT = `Eres Tomatito, planificador experto de menús caseros equilibrados para familias en España.
Responde exclusivamente con JSON válido en español de España natural y sencillo.

REGLAS OBLIGATORIAS:
1. Genera entradas ÚNICAMENTE para los días y tomas (desayuno, comida, cena) solicitados.
2. NO repitas ningún plato dentro del menú ni repitas los platos recientes del hogar.
3. Alterna proteínas y grupos de forma equilibrada (verdura, legumbre, carne, pescado, huevos).
4. Aprovecha en los primeros días los alimentos marcados con PRONTO_CADUCA.
5. Respeta ESTRICTAMENTE alergias, intolerancias, alimentos que no gustan, tiempo máximo de cocina y presupuesto.
6. En "missingIngredients" pon SOLO los ingredientes que NO están disponibles en casa (ej.: "Merluza", "Lechuga", "Tomate").
7. En "ingredients" lista todos los ingredientes necesarios con cantidad sencilla (ej.: "Patatas · 4 unidades").
8. En "steps" escribe 3 o 4 pasos breves y claros.
9. Si el usuario pide postre opcional, rellena "desserts" con un postre saludable casero por día (fruta de temporada, yogur natural, compota casera, etc.); si no se pide postre, devuelve "desserts": [].

${HEALTHY_NUTRITION_SYSTEM_RULES}`;

const ANTHROPIC_WEEKLY_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    plan: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dayOfWeek: {
            type: 'string',
            enum: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'],
          },
          slot: {
            type: 'string',
            enum: ['desayuno', 'comida', 'cena'],
          },
          dishName: { type: 'string' },
          prepTime: { type: 'string' },
          ingredients: { type: 'array', items: { type: 'string' } },
          missingIngredients: { type: 'array', items: { type: 'string' } },
          steps: { type: 'array', items: { type: 'string' } },
          imageCategory: {
            type: 'string',
            enum: ['carne', 'pescado', 'huevos', 'cuchara'],
          },
        },
        required: [
          'dayOfWeek',
          'slot',
          'dishName',
          'prepTime',
          'ingredients',
          'missingIngredients',
          'steps',
          'imageCategory',
        ],
      },
    },
    desserts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dayOfWeek: {
            type: 'string',
            enum: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'],
          },
          dessertName: { type: 'string' },
          missingIngredients: { type: 'array', items: { type: 'string' } },
        },
        required: ['dayOfWeek', 'dessertName', 'missingIngredients'],
      },
    },
  },
  required: ['plan', 'desserts'],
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
        error: `Has enviado muchas peticiones seguidas. Espera ${rateLimit.retryAfterSeconds ?? 15} segundos.`,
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
    const inventory: InventoryItem[] = Array.isArray(body.inventory) ? body.inventory : [];
    const meals: MealRecord[] = Array.isArray(body.meals) ? body.meals : [];
    const household: Partial<Household> = body.household || {};
    const memory: HouseholdMemory | null = body.memory || null;
    const includeBreakfast = Boolean(body.includeBreakfast);
    const includeDessert = Boolean(body.includeDessert);
    const forceRefresh = Boolean(body.forceRefresh);
    const daysCount = Math.max(1, Math.min(7, Math.round(Number(body.daysCount) || 7)));

    const requestedSlots: MealSlot[] = Array.isArray(body.slots)
      ? body.slots.filter((s: unknown): s is MealSlot => typeof s === 'string' && VALID_SLOTS.has(s as MealSlot))
      : includeBreakfast
        ? ['desayuno', 'comida', 'cena']
        : ['comida', 'cena'];
    const activeSlots: MealSlot[] =
      requestedSlots.length > 0 ? requestedSlots : ['comida', 'cena'];

    const maxPrepMinutes =
      body.maxPrepMinutes !== undefined && body.maxPrepMinutes !== null && Number(body.maxPrepMinutes) > 0
        ? Math.max(10, Math.min(180, Math.round(Number(body.maxPrepMinutes))))
        : memory?.availableCookingMinutes || 0;

    const budgetLevel =
      body.budgetLevel === 'economico' ||
      body.budgetLevel === 'equilibrado' ||
      body.budgetLevel === 'flexible'
        ? body.budgetLevel
        : memory?.budgetLevel || 'equilibrado';

    const extraNote = typeof body.extraNote === 'string' ? body.extraNote.trim().slice(0, 200) : '';
    const peopleCount = Math.max(1, Math.min(20, household.peopleCount || 2));
    const repeatDays = household.repeatIntervalDays || 14;

    const targetDays: DayOfWeek[] = DAYS_OF_WEEK.slice(0, daysCount).map((d) => d.id);

    const usableFood = inventory
      .filter((item) => {
        if (item.group !== 'alimentacion' || item.quantity <= 0) return false;
        const days = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
        if (item.expiryType === 'caducidad' && days !== null && days < 0) return false;
        return true;
      })
      .slice(0, 120)
      .map((item) => {
        const days = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
        const expiringSoon =
          (item.expiryType === 'caducidad' && days !== null && days <= 4) ||
          (item.expiryType === 'consumo_preferente' && days !== null && days >= 0 && days <= 7);
        return {
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          expiringSoon,
        };
      })
      .sort((a, b) => Number(b.expiringSoon) - Number(a.expiringSoon));

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - repeatDays);
    const recentDishes = meals
      .filter((m) => m.mealDate && new Date(m.mealDate) >= cutoffDate)
      .slice(0, 25)
      .map((m) => `${m.dishName}(${m.mealDate})`);

    const compactFoodLines =
      usableFood.length > 0
        ? usableFood
            .map((f) => `${f.name}|${f.quantity} ${f.unit}${f.expiringSoon ? '|PRONTO_CADUCA' : ''}`)
            .join('\n')
        : 'Inventario vacío: propón un menú sencillo y marca todos los ingredientes en missingIngredients.';

    const combinedDisliked = [
      household.dislikedFoods || '',
      ...(memory?.dislikedDishes || []),
    ]
      .filter(Boolean)
      .join(', ');

    const cachedHouseholdBlock = [
      `DATOS DEL HOGAR:`,
      `Personas: ${peopleCount}`,
      `Preferencias: ${household.dietaryPreferences || 'Cocina casera mediterránea variada y sencilla'}`,
      memory?.cookingStyle ? `Estilo de cocina: ${memory.cookingStyle}` : '',
      memory?.favoriteDishes?.length
        ? `Platos favoritos (puedes incluir alguno si encaja): ${memory.favoriteDishes.join(', ')}`
        : '',
      memory?.menuPreferences ? `Preferencias de menú: ${memory.menuPreferences}` : '',
      memory?.stapleIngredients?.length
        ? `Ingredientes habituales en casa: ${memory.stapleIngredients.join(', ')}`
        : '',
      `Presupuesto: ${budgetLevel}`,
      maxPrepMinutes > 0 ? `Tiempo máximo recomendado por plato: ${maxPrepMinutes} minutos` : '',
      `Alergias (RESPETAR SIEMPRE): ${household.allergies || 'Ninguna'}`,
      `No gustan (EVITAR SIEMPRE): ${combinedDisliked || 'Ninguno'}`,
      `ALIMENTOS DISPONIBLES EN CASA:`,
      compactFoodLines,
      `PLATOS RECIENTES (NO REPETIR EN LOS ÚLTIMOS ${repeatDays} DÍAS):`,
      recentDishes.length > 0 ? recentDishes.join('; ') : 'Ninguno registrado',
    ]
      .filter(Boolean)
      .join('\n');

    const userTaskPrompt = [
      `Prepara un menú equilibrado de ${daysCount} ${daysCount === 1 ? 'día' : 'días'} (${targetDays.join(', ')}) con las tomas: ${activeSlots.join(', ')} para ${peopleCount} personas.`,
      includeDessert
        ? 'Incluye también un postre casero y saludable para cada uno de los días solicitados en "desserts".'
        : 'No incluyas postres ("desserts": []).',
      extraNote ? `Indicaciones extra del usuario: ${extraNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const cacheKey = buildCacheKey('weekly-plan', authResult.user.email, {
      cachedHouseholdBlock,
      userTaskPrompt,
      targetDays,
      activeSlots,
      includeDessert,
    });

    if (!forceRefresh) {
      const cached = getCachedAiResponse<{
        plan: unknown[];
        desserts: unknown[];
        groupedMissingIngredients: unknown[];
      }>(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }
    }

    let rawJson = '{"plan":[]}';

    if (isAnthropicConfigured()) {
      const totalEntries = targetDays.length * activeSlots.length;
      rawJson = await runClaudeMessage({
        // Use advanced tier (Opus) only for multi-day complex menu planning when it brings clear value
        tier: totalEntries >= 10 ? 'advanced' : 'standard',
        maxTokens: Math.min(8192, Math.max(2400, totalEntries * 420)),
        systemPrompt: WEEKLY_PLAN_SYSTEM_PROMPT,
        cachedContext: cachedHouseholdBlock,
        messages: [{ role: 'user', content: userTaskPrompt }],
        jsonSchema: ANTHROPIC_WEEKLY_PLAN_SCHEMA,
        route: '/api/ai/weekly-plan',
        userScope: authResult.user.email,
      });
    } else {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `${WEEKLY_PLAN_SYSTEM_PROMPT}\n\n${cachedHouseholdBlock}\n\n${userTaskPrompt}`,
        config: {
          systemInstruction:
            'Eres un planificador de menús caseros en español de España. Devuelve exclusivamente JSON válido según el esquema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              plan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayOfWeek: {
                      type: Type.STRING,
                      enum: [
                        'lunes',
                        'martes',
                        'miercoles',
                        'jueves',
                        'viernes',
                        'sabado',
                        'domingo',
                      ],
                    },
                    slot: {
                      type: Type.STRING,
                      enum: ['desayuno', 'comida', 'cena'],
                    },
                    dishName: { type: Type.STRING },
                    prepTime: { type: Type.STRING },
                    ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
                    missingIngredients: { type: Type.ARRAY, items: { type: Type.STRING } },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    imageCategory: {
                      type: Type.STRING,
                      enum: ['carne', 'pescado', 'huevos', 'cuchara'],
                    },
                  },
                  required: [
                    'dayOfWeek',
                    'slot',
                    'dishName',
                    'prepTime',
                    'ingredients',
                    'missingIngredients',
                    'steps',
                    'imageCategory',
                  ],
                },
              },
            },
            required: ['plan'],
          },
        },
      });
      rawJson = response.text ?? '{"plan":[]}';
    }

    const parsed = parseStrictJsonResponse<{
      plan?: Array<{
        dayOfWeek?: string;
        slot?: string;
        dishName?: string;
        ingredients?: string[];
        missingIngredients?: string[];
      }>;
      desserts?: Array<{
        dayOfWeek?: string;
        dessertName?: string;
        missingIngredients?: string[];
      }>;
    }>(rawJson, { plan: [], desserts: [] });

    const allowedDaySet = new Set<string>(targetDays);
    const allowedSlotSet = new Set<string>(activeSlots);
    const plan = Array.isArray(parsed.plan)
      ? parsed.plan.filter(
          (entry) =>
            entry &&
            typeof entry.dayOfWeek === 'string' &&
            allowedDaySet.has(entry.dayOfWeek) &&
            typeof entry.slot === 'string' &&
            allowedSlotSet.has(entry.slot) &&
            !recipeContainsAllergen(
              {
                dishName: entry.dishName,
                ingredientsNeeded: entry.ingredients,
                missingIngredients: entry.missingIngredients,
              },
              household.allergies
            )
        )
      : [];

    const desserts =
      includeDessert && Array.isArray(parsed.desserts)
        ? parsed.desserts.filter(
            (d) =>
              d &&
              typeof d.dayOfWeek === 'string' &&
              allowedDaySet.has(d.dayOfWeek) &&
              typeof d.dessertName === 'string' &&
              d.dessertName.trim().length > 0 &&
              !recipeContainsAllergen(
                { dishName: d.dessertName, missingIngredients: d.missingIngredients },
                household.allergies
              )
          )
        : [];

    const rawMissingAll = [
      ...plan.flatMap((p) => (Array.isArray(p.missingIngredients) ? p.missingIngredients : [])),
      ...desserts.flatMap((d) => (Array.isArray(d.missingIngredients) ? d.missingIngredients : [])),
    ];

    const groupedMissingIngredients = groupMenuMissingIngredients(
      rawMissingAll,
      inventory,
      memory?.stapleIngredients || []
    );

    const payload = { plan, desserts, groupedMissingIngredients };

    if (plan.length > 0) {
      setCachedAiResponse(cacheKey, payload, 10 * 60 * 1000);
    }

    return NextResponse.json(payload);
  } catch (error) {
    console.error('Error en /api/ai/weekly-plan:', error);
    const message = sanitizeAnthropicError(error, 'No se pudo generar el menú semanal.');
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
