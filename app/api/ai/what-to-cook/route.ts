import { NextRequest, NextResponse } from 'next/server';
import { Type } from '@google/genai';
import {
  ALLOWED_VISION_MEDIA_TYPES,
  AllowedImageMediaType,
  VisionImageInput,
  checkAnthropicRateLimit,
  isAnthropicConfigured,
  parseStrictJsonResponse,
  runClaudeMessage,
  runClaudeMultiVisionJson,
  sanitizeAnthropicError,
} from '@/lib/anthropic-server';
import { GEMINI_MODEL, getGeminiClient } from '@/lib/gemini-server';
import {
  DEFAULT_HOUSEHOLD_STAPLES,
  HEALTHY_NUTRITION_SYSTEM_RULES,
  parsePrepMinutes,
  rankWhatToCookRecipes,
  recipeContainsAllergen,
} from '@/lib/nutrition-engine';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  COOKING_MEAL_INTENTS,
  CookingMealIntent,
  FOOD_CATEGORIES,
  Household,
  HouseholdMemory,
  ImageCategory,
  InventoryItem,
  MealRecord,
  ProductCategory,
  SHOPPING_CATEGORIES,
  ShoppingCategory,
  StorageLocation,
  UNITS,
  UnitType,
  WhatToCookDetectedItem,
  WhatToCookRecipe,
  getDaysUntilExpiry,
} from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_INTENTS = new Set<CookingMealIntent>(COOKING_MEAL_INTENTS.map((m) => m.id));
const VALID_FOOD_CATEGORIES = new Set<string>(FOOD_CATEGORIES);
const VALID_UNITS = new Set<string>(UNITS);
const VALID_SHOPPING_CATEGORIES = new Set<string>(SHOPPING_CATEGORIES);
const VALID_LOCATIONS = new Set<StorageLocation>([
  'nevera',
  'congelador',
  'despensa',
  'armario',
  'otro',
]);
const VALID_IMAGE_CATEGORIES = new Set<ImageCategory>([
  'carne',
  'pescado',
  'huevos',
  'cuchara',
]);

const MAX_IMAGES = 5;
const MAX_SINGLE_IMAGE_CHARS = 4_500_000;
const MAX_TOTAL_IMAGE_CHARS = 14_000_000;

const WHAT_TO_COOK_SYSTEM_PROMPT = `Eres Tomatito, ayudante inteligente de cocina, alimentación saludable y gestión doméstica de «Mi Casa».
Hablas siempre en español de España natural, cercano, sencillo y sin tecnicismos.

TU MISIÓN EN «¿QUÉ PUEDO COCINAR?»:
1. Analiza TODAS las fotografías enviadas juntas (pueden ser nevera, despensa, ingredientes sobre la mesa, un solo alimento, frutas, verduras, restos aprovechables o postres). El usuario nunca tiene que indicarte qué tipo de foto es; dedúcelo tú automáticamente.
2. Unifica y deduplica los ingredientes detectados en todas las fotos para evitar duplicados.
3. Sé honesto y prudente con la visión:
   - Clasifica cada elemento como "identificado_claro" (claro y reconocible), "probable" (parece ser algo pero conviene confirmar) o "no_identificado" (no se distingue con seguridad).
   - NUNCA inventes cantidades ni productos ocultos. Si no puedes justificar visualmente la cantidad, devuelve estimatedQuantity = null.
   - Si hay algún elemento "probable" o "no_identificado", redacta UNA única pregunta breve y amable en "confirmationQuestion" (ej.: «Creo que tienes calabacines y berenjenas. ¿Es correcto?»). Si todo es claro, deja "confirmationQuestion" como cadena vacía "".
4. Propón exactamente 4 recetas caseras (para que podamos mostrar las 3 mejores ya filtradas y ordenadas) adaptadas al momento elegido ("desayuno", "comida", "cena", "postre", "merienda", "aperitivo" o "sorprendeme").
5. Aprovecha primero los alimentos de las fotografías y los disponibles en el inventario de casa (especialmente los marcados como PRONTO_CADUCA).
6. En cada receta separa con honestidad:
   - "ingredientsNeeded": lista completa de ingredientes con cantidad sencilla (ej. "Calabacín · 2 unidades").
   - "fromPhotos": nombres de ingredientes detectados en las fotos que usa esta receta.
   - "fromInventory": nombres de ingredientes del inventario de casa que usa esta receta.
   - "unconfirmedStaples": básicos de cocina que usa la receta (aceite de oliva, sal, pimienta, ajo, vinagre, especias, harina...) y que NO están confirmados ni en el inventario ni en los básicos habituales del hogar.
   - "missingIngredients": ingredientes reales que faltan comprar (con cantidad numérica, unidad permitida y categoría de supermercado).
7. Explica en "nutritionNote" en 1 frase sencilla por qué el plato es una opción equilibrada (sin tono moralista).
8. Escribe entre 4 y 6 pasos breves, claros y fáciles de seguir por cualquier persona en "steps".
9. Devuelve EXCLUSIVAMENTE JSON válido siguiendo el esquema exacto.

${HEALTHY_NUTRITION_SYSTEM_RULES}`;

const ANTHROPIC_WHAT_TO_COOK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sceneSummary: { type: 'string' },
    confirmationQuestion: { type: 'string' },
    detectedItems: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          category: { type: 'string', enum: [...FOOD_CATEGORIES] },
          status: {
            type: 'string',
            enum: ['identificado_claro', 'probable', 'no_identificado'],
          },
          confidence: { type: 'string', enum: ['alta', 'media', 'baja'] },
          visualDescription: { type: 'string' },
          estimatedQuantity: { type: ['number', 'null'] },
          unit: { type: 'string', enum: [...UNITS] },
          location: {
            type: 'string',
            enum: ['nevera', 'congelador', 'despensa', 'armario', 'otro'],
          },
          observations: { type: 'string' },
          confirmationNeeded: { type: 'boolean' },
        },
        required: [
          'name',
          'category',
          'status',
          'confidence',
          'visualDescription',
          'estimatedQuantity',
          'unit',
          'location',
          'observations',
          'confirmationNeeded',
        ],
      },
    },
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dishName: { type: 'string' },
          prepTime: { type: 'string' },
          prepMinutes: { type: 'number' },
          servings: { type: 'number' },
          difficulty: { type: 'string', enum: ['Muy fácil', 'Fácil', 'Media'] },
          summary: { type: 'string' },
          nutritionNote: { type: 'string' },
          labels: { type: 'array', items: { type: 'string' } },
          ingredientsNeeded: { type: 'array', items: { type: 'string' } },
          fromPhotos: { type: 'array', items: { type: 'string' } },
          fromInventory: { type: 'array', items: { type: 'string' } },
          unconfirmedStaples: { type: 'array', items: { type: 'string' } },
          missingIngredients: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string' },
                quantity: { type: 'number' },
                unit: { type: 'string', enum: [...UNITS] },
                shoppingCategory: { type: 'string', enum: [...SHOPPING_CATEGORIES] },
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
          'prepMinutes',
          'servings',
          'difficulty',
          'summary',
          'nutritionNote',
          'labels',
          'ingredientsNeeded',
          'fromPhotos',
          'fromInventory',
          'unconfirmedStaples',
          'missingIngredients',
          'steps',
          'imageCategory',
        ],
      },
    },
  },
  required: ['sceneSummary', 'confirmationQuestion', 'detectedItems', 'recipes'],
};

const MORE_IDEAS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    recipes: ANTHROPIC_WHAT_TO_COOK_SCHEMA.properties
      ? (ANTHROPIC_WHAT_TO_COOK_SCHEMA.properties as Record<string, unknown>).recipes
      : { type: 'array' },
  },
  required: ['recipes'],
};

function sanitizeImages(rawImages: unknown): {
  ok: true;
  images: VisionImageInput[];
} | {
  ok: false;
  error: string;
} {
  if (!Array.isArray(rawImages)) {
    return { ok: true, images: [] };
  }
  if (rawImages.length > MAX_IMAGES) {
    return {
      ok: false,
      error: `Puedes enviar como máximo ${MAX_IMAGES} fotografías en cada sesión.`,
    };
  }

  let totalChars = 0;
  const cleaned: VisionImageInput[] = [];

  for (const entry of rawImages) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawBase64 = typeof rec.base64 === 'string' ? rec.base64.trim() : '';
    const mediaType = typeof rec.mediaType === 'string' ? rec.mediaType.trim() : 'image/jpeg';

    if (!rawBase64) continue;
    if (!ALLOWED_VISION_MEDIA_TYPES.has(mediaType as AllowedImageMediaType)) {
      return {
        ok: false,
        error: 'Formato de fotografía no admitido. Usa JPG, PNG o WebP.',
      };
    }
    if (rawBase64.length > MAX_SINGLE_IMAGE_CHARS) {
      return {
        ok: false,
        error: 'Una de las fotografías ocupa demasiado espacio. Intenta hacerla de nuevo.',
      };
    }
    totalChars += rawBase64.length;
    if (totalChars > MAX_TOTAL_IMAGE_CHARS) {
      return {
        ok: false,
        error: 'El conjunto de fotografías supera el tamaño máximo permitido.',
      };
    }
    cleaned.push({
      base64: rawBase64,
      mediaType: mediaType as AllowedImageMediaType,
    });
  }

  return { ok: true, images: cleaned };
}

function normalizeDetectedItems(rawItems: unknown): WhatToCookDetectedItem[] {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set<string>();
  const out: WhatToCookDetectedItem[] = [];

  for (let idx = 0; idx < rawItems.length; idx++) {
    const raw = rawItems[idx];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const name = String(item.name || '').trim().slice(0, 80);
    if (!name) continue;

    const dedupeKey = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const categoryRaw = String(item.category || 'Otros alimentos');
    const category = (
      VALID_FOOD_CATEGORIES.has(categoryRaw) ? categoryRaw : 'Otros alimentos'
    ) as ProductCategory;

    const unitRaw = String(item.unit || 'unidades');
    const unit = (VALID_UNITS.has(unitRaw) ? unitRaw : 'unidades') as UnitType;

    const locRaw = String(item.location || 'nevera') as StorageLocation;
    const location: StorageLocation = VALID_LOCATIONS.has(locRaw) ? locRaw : 'nevera';

    const status =
      item.status === 'identificado_claro' ||
      item.status === 'probable' ||
      item.status === 'no_identificado'
        ? item.status
        : 'probable';

    const confidence =
      item.confidence === 'alta' || item.confidence === 'media' || item.confidence === 'baja'
        ? item.confidence
        : status === 'identificado_claro'
          ? 'alta'
          : status === 'probable'
            ? 'media'
            : 'baja';

    const qtyNum =
      typeof item.estimatedQuantity === 'number' &&
      Number.isFinite(item.estimatedQuantity) &&
      item.estimatedQuantity > 0
        ? Math.min(10000, Math.round(item.estimatedQuantity * 100) / 100)
        : null;

    out.push({
      id: `wtc_${Date.now()}_${idx}`,
      name,
      category,
      group: 'alimentacion',
      status,
      confidence,
      visualDescription: String(item.visualDescription || '').trim().slice(0, 140),
      estimatedQuantity: qtyNum,
      unit,
      location,
      observations: String(item.observations || '').trim().slice(0, 140),
      confirmationNeeded: Boolean(item.confirmationNeeded) || status !== 'identificado_claro',
    });
  }

  return out.slice(0, 30);
}

function normalizeRecipes(rawRecipes: unknown, defaultServings: number): WhatToCookRecipe[] {
  if (!Array.isArray(rawRecipes)) return [];
  const out: WhatToCookRecipe[] = [];

  for (const raw of rawRecipes) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const dishName = String(r.dishName || '').trim().slice(0, 100);
    if (!dishName) continue;

    const prepTime = String(r.prepTime || '25 min').trim().slice(0, 40);
    const prepMinutes =
      typeof r.prepMinutes === 'number' && Number.isFinite(r.prepMinutes) && r.prepMinutes > 0
        ? Math.min(240, Math.round(r.prepMinutes))
        : parsePrepMinutes(prepTime, 25);

    const difficulty =
      r.difficulty === 'Muy fácil' || r.difficulty === 'Fácil' || r.difficulty === 'Media'
        ? r.difficulty
        : 'Fácil';

    const servings =
      typeof r.servings === 'number' && Number.isFinite(r.servings) && r.servings >= 1
        ? Math.min(20, Math.round(r.servings))
        : defaultServings;

    const imageCategoryRaw = String(r.imageCategory || 'cuchara') as ImageCategory;
    const imageCategory: ImageCategory = VALID_IMAGE_CATEGORIES.has(imageCategoryRaw)
      ? imageCategoryRaw
      : 'cuchara';

    const missingIngredients = Array.isArray(r.missingIngredients)
      ? r.missingIngredients
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => {
            const uRaw = String(m.unit || 'unidades');
            const cRaw = String(m.shoppingCategory || 'Despensa');
            return {
              name: String(m.name || '').trim().slice(0, 80),
              quantity:
                typeof m.quantity === 'number' && Number.isFinite(m.quantity) && m.quantity > 0
                  ? Math.min(10000, Math.round(m.quantity * 100) / 100)
                  : 1,
              unit: (VALID_UNITS.has(uRaw) ? uRaw : 'unidades') as UnitType,
              shoppingCategory: (VALID_SHOPPING_CATEGORIES.has(cRaw)
                ? cRaw
                : 'Despensa') as ShoppingCategory,
            };
          })
          .filter((m) => m.name.length > 0)
      : [];

    const toStringArray = (val: unknown, limit = 16): string[] =>
      Array.isArray(val)
        ? val
            .map((v) => String(v || '').trim())
            .filter(Boolean)
            .slice(0, limit)
        : [];

    out.push({
      dishName,
      prepTime,
      prepMinutes,
      servings,
      difficulty,
      summary: String(r.summary || 'Receta casera equilibrada y fácil de preparar.').trim(),
      nutritionNote: String(
        r.nutritionNote || 'Opción casera y equilibrada aprovechando ingredientes frescos.'
      ).trim(),
      labels: toStringArray(r.labels, 4),
      ingredientsNeeded: toStringArray(r.ingredientsNeeded, 20),
      fromPhotos: toStringArray(r.fromPhotos, 14),
      fromInventory: toStringArray(r.fromInventory, 14),
      unconfirmedStaples: toStringArray(r.unconfirmedStaples, 8),
      missingIngredients,
      steps: toStringArray(r.steps, 10),
      imageCategory,
    });
  }

  return out;
}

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
    const body = (await req.json()) as Record<string, unknown>;
    const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
    if (!hhAuth.ok) {
      return hhAuth.response;
    }
    const mealIntentRaw = typeof body.mealIntent === 'string' ? body.mealIntent.trim() : 'sorprendeme';
    const mealIntent: CookingMealIntent = VALID_INTENTS.has(mealIntentRaw as CookingMealIntent)
      ? (mealIntentRaw as CookingMealIntent)
      : 'sorprendeme';

    const imagesCheck = sanitizeImages(body.images);
    if (!imagesCheck.ok) {
      return NextResponse.json({ error: imagesCheck.error }, { status: 400 });
    }
    const images = imagesCheck.images;

    const preDetectedNames: string[] = Array.isArray(body.preDetectedItems)
      ? body.preDetectedItems
          .map((item) =>
            typeof item === 'string'
              ? item.trim()
              : item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string'
                ? (item as { name: string }).name.trim()
                : ''
          )
          .filter(Boolean)
          .slice(0, 30)
      : [];

    if (images.length === 0 && preDetectedNames.length === 0) {
      return NextResponse.json(
        { error: 'Haz o elige al menos una fotografía de tus alimentos para poder ayudarte.' },
        { status: 400 }
      );
    }

    const household: Partial<Household> = (body.household as Partial<Household>) || {};
    const memory: HouseholdMemory | null = (body.memory as HouseholdMemory | null) || null;
    const inventory: InventoryItem[] = Array.isArray(body.inventory)
      ? (body.inventory as InventoryItem[]).slice(0, 140)
      : [];
    const meals: MealRecord[] = Array.isArray(body.meals)
      ? (body.meals as MealRecord[]).slice(0, 40)
      : [];
    const excludeDishNames: string[] = Array.isArray(body.excludeDishNames)
      ? body.excludeDishNames
          .map((d) => String(d || '').trim().slice(0, 90))
          .filter(Boolean)
          .slice(0, 20)
      : [];

    const confirmedStaples: string[] = Array.isArray(body.confirmedStaples)
      ? body.confirmedStaples
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .slice(0, 30)
      : memory?.stapleIngredients?.length
        ? memory.stapleIngredients
        : [];

    const peopleCount = Math.max(1, Math.min(20, Number(body.servings) || household.peopleCount || 2));
    const userClarification =
      typeof body.userClarification === 'string' ? body.userClarification.trim().slice(0, 240) : '';

    const usableInventory = inventory
      .filter((item) => {
        if (item.group !== 'alimentacion' || item.quantity <= 0) return false;
        const days = item.expiryDate ? getDaysUntilExpiry(item.expiryDate) : null;
        if (item.expiryType === 'caducidad' && days !== null && days < 0) return false;
        return true;
      })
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

    const recentDishes = meals
      .slice(0, 20)
      .map((m) => `${m.dishName}${m.mealDate ? ` (${m.mealDate})` : ''}`);

    const combinedDisliked = [
      household.dislikedFoods || '',
      ...(memory?.dislikedDishes || []),
    ]
      .filter(Boolean)
      .join(', ');

    const householdContext = [
      `PERFIL DEL HOGAR:`,
      `- Personas: ${peopleCount}`,
      `- Preferencias alimentarias: ${household.dietaryPreferences || 'Cocina casera mediterránea equilibrada'}`,
      memory?.cookingStyle ? `- Estilo de cocina: ${memory.cookingStyle}` : '',
      memory?.availableCookingMinutes
        ? `- Tiempo habitual disponible: ${memory.availableCookingMinutes} min`
        : '',
      `- Alergias e intolerancias (PROHIBIDO INCLUIR): ${household.allergies || 'Ninguna'}`,
      `- Alimentos que no gustan (EVITAR): ${combinedDisliked || 'Ninguno'}`,
      `- Básicos confirmados en casa: ${
        confirmedStaples.length > 0
          ? confirmedStaples.join(', ')
          : `Ninguno confirmado explícitamente (marca básicos habituales como ${DEFAULT_HOUSEHOLD_STAPLES.join(', ')} en unconfirmedStaples si los necesita la receta)`
      }`,
      `- Inventario disponible en Mi casa (complementario a las fotos): ${
        usableInventory.length > 0
          ? usableInventory
              .slice(0, 60)
              .map((u) => `${u.name} (${u.quantity} ${u.unit}${u.expiringSoon ? ', PRONTO_CADUCA' : ''})`)
              .join('; ')
          : 'Sin productos anotados aún'
      }`,
      `- Comidas recientes (evita repetir): ${recentDishes.length > 0 ? recentDishes.join('; ') : 'Ninguna'}`,
    ]
      .filter(Boolean)
      .join('\n');

    const intentMeta = COOKING_MEAL_INTENTS.find((i) => i.id === mealIntent);
    const isMoreIdeasMode = images.length === 0 && preDetectedNames.length > 0;

    const userPrompt = isMoreIdeasMode
      ? [
          `El usuario quiere VER MÁS IDEAS nuevas para: ${intentMeta?.label || mealIntent} (${peopleCount} personas).`,
          `Ingredientes detectados y confirmados de sus fotografías: ${preDetectedNames.join(', ')}.`,
          excludeDishNames.length > 0
            ? `NO repitas ninguno de estos platos ya mostrados: ${excludeDishNames.join(', ')}.`
            : '',
          userClarification ? `Aclaración del usuario: ${userClarification}` : '',
          `Propón 4 recetas nuevas, distintas, saludables y realistas aprovechando estos ingredientes.`,
        ]
          .filter(Boolean)
          .join('\n')
      : [
          `El usuario ha enviado ${images.length} ${images.length === 1 ? 'fotografía' : 'fotografías'} y le apetece preparar: ${intentMeta?.label || mealIntent} (${intentMeta?.hint || ''}) para ${peopleCount} personas.`,
          userClarification ? `Nota o aclaración del usuario: ${userClarification}` : '',
          excludeDishNames.length > 0
            ? `Evita proponer estos platos: ${excludeDishNames.join(', ')}.`
            : '',
          `Identifica y unifica los alimentos visibles en todas las fotos sin duplicarlos, indica cualquier duda en confirmationQuestion, y propón 4 recetas saludables y prácticas adaptadas a «${intentMeta?.label || mealIntent}».`,
        ]
          .filter(Boolean)
          .join('\n');

    let rawJson = '';
    let provider: 'anthropic' | 'gemini' = 'anthropic';

    if (isAnthropicConfigured()) {
      provider = 'anthropic';
      if (isMoreIdeasMode) {
        rawJson = await runClaudeMessage({
          tier: 'standard',
          maxTokens: 4600,
          systemPrompt: WHAT_TO_COOK_SYSTEM_PROMPT,
          cachedContext: householdContext,
          messages: [{ role: 'user', content: userPrompt }],
          jsonSchema: MORE_IDEAS_SCHEMA,
          route: '/api/ai/what-to-cook#more',
          userScope: authResult.user.email,
        });
      } else {
        rawJson = await runClaudeMultiVisionJson({
          images,
          tier: 'vision',
          maxTokens: 5400,
          systemPrompt: WHAT_TO_COOK_SYSTEM_PROMPT,
          cachedContext: householdContext,
          userPrompt,
          jsonSchema: ANTHROPIC_WHAT_TO_COOK_SCHEMA,
          route: '/api/ai/what-to-cook',
          userScope: authResult.user.email,
        });
      }
    } else {
      provider = 'gemini';
      const ai = getGeminiClient();
      const contents: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [
        ...images.map((img) => ({
          inlineData: { mimeType: img.mediaType, data: img.base64 },
        })),
        {
          text: `${WHAT_TO_COOK_SYSTEM_PROMPT}\n\n${householdContext}\n\n${userPrompt}`,
        },
      ];

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: isMoreIdeasMode
            ? {
                type: Type.OBJECT,
                properties: {
                  recipes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dishName: { type: Type.STRING },
                        prepTime: { type: Type.STRING },
                        prepMinutes: { type: Type.NUMBER },
                        servings: { type: Type.NUMBER },
                        difficulty: { type: Type.STRING, enum: ['Muy fácil', 'Fácil', 'Media'] },
                        summary: { type: Type.STRING },
                        nutritionNote: { type: Type.STRING },
                        labels: { type: Type.ARRAY, items: { type: Type.STRING } },
                        ingredientsNeeded: { type: Type.ARRAY, items: { type: Type.STRING } },
                        fromPhotos: { type: Type.ARRAY, items: { type: Type.STRING } },
                        fromInventory: { type: Type.ARRAY, items: { type: Type.STRING } },
                        unconfirmedStaples: { type: Type.ARRAY, items: { type: Type.STRING } },
                        missingIngredients: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              name: { type: Type.STRING },
                              quantity: { type: Type.NUMBER },
                              unit: { type: Type.STRING, enum: [...UNITS] },
                              shoppingCategory: {
                                type: Type.STRING,
                                enum: [...SHOPPING_CATEGORIES],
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
                        'prepMinutes',
                        'servings',
                        'difficulty',
                        'summary',
                        'nutritionNote',
                        'labels',
                        'ingredientsNeeded',
                        'fromPhotos',
                        'fromInventory',
                        'unconfirmedStaples',
                        'missingIngredients',
                        'steps',
                        'imageCategory',
                      ],
                    },
                  },
                },
                required: ['recipes'],
              }
            : {
                type: Type.OBJECT,
                properties: {
                  sceneSummary: { type: Type.STRING },
                  confirmationQuestion: { type: Type.STRING },
                  detectedItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        category: { type: Type.STRING, enum: [...FOOD_CATEGORIES] },
                        status: {
                          type: Type.STRING,
                          enum: ['identificado_claro', 'probable', 'no_identificado'],
                        },
                        confidence: { type: Type.STRING, enum: ['alta', 'media', 'baja'] },
                        visualDescription: { type: Type.STRING },
                        estimatedQuantity: { type: Type.NUMBER, nullable: true },
                        unit: { type: Type.STRING, enum: [...UNITS] },
                        location: {
                          type: Type.STRING,
                          enum: ['nevera', 'congelador', 'despensa', 'armario', 'otro'],
                        },
                        observations: { type: Type.STRING },
                        confirmationNeeded: { type: Type.BOOLEAN },
                      },
                      required: [
                        'name',
                        'category',
                        'status',
                        'confidence',
                        'visualDescription',
                        'unit',
                        'location',
                        'observations',
                        'confirmationNeeded',
                      ],
                    },
                  },
                  recipes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dishName: { type: Type.STRING },
                        prepTime: { type: Type.STRING },
                        prepMinutes: { type: Type.NUMBER },
                        servings: { type: Type.NUMBER },
                        difficulty: { type: Type.STRING, enum: ['Muy fácil', 'Fácil', 'Media'] },
                        summary: { type: Type.STRING },
                        nutritionNote: { type: Type.STRING },
                        labels: { type: Type.ARRAY, items: { type: Type.STRING } },
                        ingredientsNeeded: { type: Type.ARRAY, items: { type: Type.STRING } },
                        fromPhotos: { type: Type.ARRAY, items: { type: Type.STRING } },
                        fromInventory: { type: Type.ARRAY, items: { type: Type.STRING } },
                        unconfirmedStaples: { type: Type.ARRAY, items: { type: Type.STRING } },
                        missingIngredients: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              name: { type: Type.STRING },
                              quantity: { type: Type.NUMBER },
                              unit: { type: Type.STRING, enum: [...UNITS] },
                              shoppingCategory: {
                                type: Type.STRING,
                                enum: [...SHOPPING_CATEGORIES],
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
                        'prepMinutes',
                        'servings',
                        'difficulty',
                        'summary',
                        'nutritionNote',
                        'labels',
                        'ingredientsNeeded',
                        'fromPhotos',
                        'fromInventory',
                        'unconfirmedStaples',
                        'missingIngredients',
                        'steps',
                        'imageCategory',
                      ],
                    },
                  },
                },
                required: ['sceneSummary', 'confirmationQuestion', 'detectedItems', 'recipes'],
              },
        },
      });
      rawJson = response.text ?? '{"sceneSummary":"","confirmationQuestion":"","detectedItems":[],"recipes":[]}';
    }

    const parsed = parseStrictJsonResponse<{
      sceneSummary?: string;
      confirmationQuestion?: string;
      detectedItems?: unknown[];
      recipes?: unknown[];
    }>(rawJson, {
      sceneSummary: '',
      confirmationQuestion: '',
      detectedItems: [],
      recipes: [],
    });

    const detectedItems = normalizeDetectedItems(parsed.detectedItems);
    const normalizedRecipes = normalizeRecipes(parsed.recipes, peopleCount);

    // Deterministic server-side allergen exclusion safety net
    const safeRecipes = normalizedRecipes.filter(
      (r) => !recipeContainsAllergen(r, household.allergies)
    );

    // Rank by (1) availability, (2) nutritional balance, (3) meal fit, (4) prep time, (5) variety
    const rankedRecipes = rankWhatToCookRecipes(safeRecipes, {
      mealIntent,
      recentMeals: meals,
      confirmedStaples,
      inventory,
    }).slice(0, 3);

    return NextResponse.json({
      mealIntent,
      sceneSummary: String(parsed.sceneSummary || '').trim(),
      confirmationQuestion: String(parsed.confirmationQuestion || '').trim(),
      detectedItems,
      recipes: rankedRecipes,
      provider,
    });
  } catch (error) {
    console.error('Error en /api/ai/what-to-cook:', error);
    const message = sanitizeAnthropicError(
      error,
      'No hemos podido analizar las fotografías en este momento. Inténtalo de nuevo.'
    );
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
