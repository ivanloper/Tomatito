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
  recipeContainsAllergen,
} from '@/lib/nutrition-engine';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  getDaysUntilExpiry,
} from '@/lib/types';

const ALLOWED_UNITS = [
  'unidades',
  'paquetes',
  'botellas',
  'botes',
  'cajas',
  'gramos',
  'kilogramos',
  'mililitros',
  'litros',
] as const;

const ALLOWED_SHOPPING_CATEGORIES = [
  'Fruta y verdura',
  'Carnicería',
  'Pescadería',
  'Lácteos',
  'Despensa',
  'Congelados',
  'Limpieza',
  'Higiene',
  'Otros',
] as const;

const RECIPES_SYSTEM_PROMPT = `Eres Tomatito, cocinero doméstico español cercano, práctico y experto en cocina casera mediterránea equilibrada.
Devuelve siempre español de España natural, claro y fácil de seguir, exclusivamente en el formato JSON solicitado.

REGLAS OBLIGATORIAS:
1. Propón entre 3 y 4 recetas caseras, sencillas y realistas.
2. PRIORIZA recetas que aprovechen al máximo los alimentos marcados como PRONTO_CADUCA y los ya disponibles en casa.
3. NUNCA incluyas en "availableIngredients" un ingrediente que no figure en la lista de alimentos disponibles. Usa el "inventoryItemId" exacto de la lista y una "suggestedDeductQty" numérica coherente con su "unit".
4. Si falta algún ingrediente necesario (salvo agua o básicos ya confirmados en casa), inclúyelo en "missingIngredients" con cantidad, unidad permitida y categoría de supermercado.
5. Respeta ESTRICTAMENTE alergias, intolerancias y alimentos que no gustan.
6. Nunca afirmes que un alimento es 100% seguro solo por la fecha; recuerda comprobar aspecto y olor si aplica.
7. Explica los pasos con frases breves y claras (4-6 pasos por receta), añade una breve nota nutricional en "nutritionNote" y hasta 3 etiquetas justificadas en "labels".
8. Clasifica "imageCategory" en "carne", "pescado", "huevos" o "cuchara".

${HEALTHY_NUTRITION_SYSTEM_RULES}`;

const ANTHROPIC_RECIPES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dishName: { type: 'string' },
          prepTime: { type: 'string' },
          difficulty: { type: 'string', enum: ['Muy fácil', 'Fácil', 'Media'] },
          servings: { type: 'number' },
          summary: { type: 'string' },
          nutritionNote: { type: 'string' },
          labels: { type: 'array', items: { type: 'string' } },
          usesExpiringItems: { type: 'array', items: { type: 'string' } },
          availableIngredients: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string' },
                amount: { type: 'string' },
                inventoryItemId: { type: ['string', 'null'] },
                suggestedDeductQty: { type: 'number' },
                unit: { type: 'string', enum: [...ALLOWED_UNITS] },
              },
              required: ['name', 'amount', 'inventoryItemId', 'suggestedDeductQty', 'unit'],
            },
          },
          missingIngredients: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string' },
                quantity: { type: 'number' },
                unit: { type: 'string', enum: [...ALLOWED_UNITS] },
                shoppingCategory: { type: 'string', enum: [...ALLOWED_SHOPPING_CATEGORIES] },
              },
              required: ['name', 'quantity', 'unit', 'shoppingCategory'],
            },
          },
          steps: { type: 'array', items: { type: 'string' } },
          imageCategory: { type: 'string', enum: ['carne', 'pescado', 'huevos', 'cuchara'] },
        },
        required: [
          'dishName',
          'prepTime',
          'difficulty',
          'servings',
          'summary',
          'nutritionNote',
          'labels',
          'usesExpiringItems',
          'availableIngredients',
          'missingIngredients',
          'steps',
          'imageCategory',
        ],
      },
    },
  },
  required: ['recipes'],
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
    const requestedServings = Math.max(
      1,
      Math.min(20, Number(body.servings) || household.peopleCount || 2)
    );
    const mealType = typeof body.mealType === 'string' ? body.mealType.slice(0, 30) : 'comida';
    const extraNote = typeof body.extraNote === 'string' ? body.extraNote.trim().slice(0, 200) : '';
    const forceRefresh = Boolean(body.forceRefresh);
    const excludeDishes: string[] = Array.isArray(body.excludeDishes)
      ? body.excludeDishes
          .filter((d: unknown): d is string => typeof d === 'string' && d.trim().length > 0)
          .slice(0, 12)
          .map((d: string) => d.trim().slice(0, 80))
      : [];

    const foodItems = inventory
      .filter((item) => item.group === 'alimentacion' && item.quantity > 0)
      .slice(0, 120);

    const usableItems: Array<{
      id: string;
      name: string;
      quantity: number;
      unit: string;
      category: string;
      expiryTag: string;
      priorityExpiring: boolean;
    }> = [];
    const excludedExpired: string[] = [];

    for (const item of foodItems) {
      const daysLeft = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
      if (item.expiryType === 'caducidad' && daysLeft !== null && daysLeft < 0) {
        excludedExpired.push(item.name);
        continue;
      }
      let expiryTag = '';
      let priorityExpiring = false;
      if (item.expiryType === 'caducidad' && daysLeft !== null && daysLeft <= 4) {
        expiryTag = `PRONTO_CADUCA(${daysLeft}d)`;
        priorityExpiring = true;
      } else if (item.expiryType === 'consumo_preferente' && daysLeft !== null && daysLeft <= 7) {
        expiryTag = daysLeft < 0 ? 'PREF_PASADO(revisar)' : `PRONTO_PREF(${daysLeft}d)`;
        priorityExpiring = daysLeft >= 0;
      }
      usableItems.push({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        category: item.category,
        expiryTag,
        priorityExpiring,
      });
    }

    if (usableItems.length === 0) {
      return NextResponse.json(
        {
          error:
            'No hay alimentos disponibles y aptos en tu inventario ahora mismo. Añade primero algunos alimentos en "Mi casa".',
        },
        { status: 400 }
      );
    }

    usableItems.sort((a, b) => Number(b.priorityExpiring) - Number(a.priorityExpiring));

    const repeatDays = household.repeatIntervalDays || 14;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - repeatDays);
    const recentMeals = meals
      .filter((m) => {
        if (!m.mealDate) return false;
        const d = new Date(m.mealDate);
        return !Number.isNaN(d.getTime()) && d >= cutoffDate;
      })
      .slice(0, 25)
      .map((m) => `${m.dishName}(${m.mealDate})`);

    const compactInventoryLines = usableItems
      .map(
        (u) =>
          `${u.id}|${u.name}|${u.quantity} ${u.unit}|${u.category}${u.expiryTag ? `|${u.expiryTag}` : ''}`
      )
      .join('\n');

    const combinedDisliked = [household.dislikedFoods || '', ...(memory?.dislikedDishes || [])]
      .filter(Boolean)
      .join(', ');

    const cachedHouseholdBlock = [
      `PERFIL DEL HOGAR:`,
      `Preferencias: ${household.dietaryPreferences || 'Cocina casera variada y equilibrada'}`,
      memory?.cookingStyle ? `Estilo de cocina: ${memory.cookingStyle}` : '',
      memory?.availableCookingMinutes
        ? `Tiempo habitual disponible: ${memory.availableCookingMinutes} min`
        : '',
      memory?.favoriteDishes?.length
        ? `Platos favoritos del hogar: ${memory.favoriteDishes.join(', ')}`
        : '',
      `Alergias (RESPETAR ESTRICTAMENTE): ${household.allergies || 'Ninguna'}`,
      `No gustan (EVITAR ESTRICTAMENTE): ${combinedDisliked || 'Ninguno'}`,
      `ALIMENTOS DISPONIBLES (formato id|nombre|cantidad|categoría|urgencia):`,
      compactInventoryLines,
      `EXCLUIDOS POR CADUCIDAD PASADA (PROHIBIDOS): ${excludedExpired.length > 0 ? excludedExpired.join(', ') : 'Ninguno'}`,
      `COMIDAS RECIENTES (${repeatDays}d, NO REPETIR NI PROPONER MUY PARECIDOS): ${recentMeals.length > 0 ? recentMeals.join('; ') : 'Ninguna'}`,
    ]
      .filter(Boolean)
      .join('\n');

    const userTaskPrompt = [
      `Genera entre 3 y 4 recetas caseras para: ${mealType} (${requestedServings} personas).`,
      extraNote ? `Petición adicional: ${extraNote}` : '',
      excludeDishes.length > 0
        ? `Evita también repetir estos platos recién mostrados: ${excludeDishes.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const cacheKey = buildCacheKey('recipes', authResult.user.email, {
      cachedHouseholdBlock,
      userTaskPrompt,
    });

    if (!forceRefresh) {
      const cached = getCachedAiResponse<{ recipes: unknown[]; excludedExpired: string[] }>(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }
    }

    let rawJson = '{"recipes":[]}';

    if (isAnthropicConfigured()) {
      rawJson = await runClaudeMessage({
        tier: 'standard',
        maxTokens: 4800,
        systemPrompt: RECIPES_SYSTEM_PROMPT,
        cachedContext: cachedHouseholdBlock,
        messages: [{ role: 'user', content: userTaskPrompt }],
        jsonSchema: ANTHROPIC_RECIPES_SCHEMA,
        route: '/api/ai/recipes',
        userScope: authResult.user.email,
      });
    } else {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `${RECIPES_SYSTEM_PROMPT}\n\n${cachedHouseholdBlock}\n\n${userTaskPrompt}`,
        config: {
          systemInstruction:
            'Responde siempre en español de España natural y sencillo. Devuelve exclusivamente JSON válido siguiendo el esquema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recipes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dishName: { type: Type.STRING },
                    prepTime: { type: Type.STRING },
                    difficulty: { type: Type.STRING, enum: ['Muy fácil', 'Fácil', 'Media'] },
                    servings: { type: Type.NUMBER },
                    summary: { type: Type.STRING },
                    usesExpiringItems: { type: Type.ARRAY, items: { type: Type.STRING } },
                    availableIngredients: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          amount: { type: Type.STRING },
                          inventoryItemId: { type: Type.STRING },
                          suggestedDeductQty: { type: Type.NUMBER },
                          unit: { type: Type.STRING, enum: [...ALLOWED_UNITS] },
                        },
                        required: ['name', 'amount'],
                      },
                    },
                    missingIngredients: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          quantity: { type: Type.NUMBER },
                          unit: { type: Type.STRING, enum: [...ALLOWED_UNITS] },
                          shoppingCategory: {
                            type: Type.STRING,
                            enum: [...ALLOWED_SHOPPING_CATEGORIES],
                          },
                        },
                        required: ['name', 'quantity', 'unit', 'shoppingCategory'],
                      },
                    },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    imageCategory: {
                      type: Type.STRING,
                      enum: ['carne', 'pescado', 'huevos', 'cuchara'],
                    },
                  },
                  required: [
                    'dishName',
                    'prepTime',
                    'difficulty',
                    'servings',
                    'summary',
                    'usesExpiringItems',
                    'availableIngredients',
                    'missingIngredients',
                    'steps',
                    'imageCategory',
                  ],
                },
              },
            },
            required: ['recipes'],
          },
        },
      });
      rawJson = response.text ?? '{"recipes":[]}';
    }

    const parsed = parseStrictJsonResponse<{ recipes?: Record<string, unknown>[] }>(rawJson, {
      recipes: [],
    });

    const realMap = new Map(usableItems.map((u) => [u.id, u]));
    const recipes = Array.isArray(parsed.recipes)
      ? parsed.recipes
          .map((r: Record<string, unknown>) => ({
            ...r,
            availableIngredients: Array.isArray(r.availableIngredients)
              ? r.availableIngredients.map((ing: Record<string, unknown>) => {
                  const matched =
                    (typeof ing.inventoryItemId === 'string' && realMap.get(ing.inventoryItemId)) ||
                    usableItems.find(
                      (u) =>
                        u.name.toLowerCase().includes(String(ing.name || '').toLowerCase()) ||
                        String(ing.name || '').toLowerCase().includes(u.name.toLowerCase())
                    );
                  return {
                    ...ing,
                    inventoryItemId: matched?.id,
                    unit: matched?.unit || ing.unit || 'unidades',
                  };
                })
              : [],
          }))
          .filter(
            (r) =>
              !recipeContainsAllergen(
                {
                  dishName: String((r as Record<string, unknown>).dishName || ''),
                  summary: String((r as Record<string, unknown>).summary || ''),
                  fromInventory: Array.isArray(r.availableIngredients)
                    ? r.availableIngredients.map((i) => String((i as Record<string, unknown>).name || ''))
                    : [],
                  missingIngredients: Array.isArray((r as Record<string, unknown>).missingIngredients)
                    ? ((r as Record<string, unknown>).missingIngredients as Array<{ name: string }>)
                    : [],
                },
                household.allergies
              )
          )
      : [];

    const payload = { recipes, excludedExpired };
    if (recipes.length > 0) {
      setCachedAiResponse(cacheKey, payload, 10 * 60 * 1000);
    }

    return NextResponse.json(payload);
  } catch (error) {
    console.error('Error en /api/ai/recipes:', error);
    const message = sanitizeAnthropicError(
      error,
      'No se pudieron generar recetas en este momento.'
    );
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
