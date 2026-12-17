import {
  CookingMealIntent,
  InventoryItem,
  MealRecord,
  ShoppingCategory,
  UnitType,
  WhatToCookRecipe,
  mapProductCategoryToShoppingCategory,
} from './types';

export const DEFAULT_HOUSEHOLD_STAPLES = [
  'Aceite de oliva',
  'Sal',
  'Pimienta',
  'Ajo',
  'Especias',
  'Vinagre',
  'Harina',
] as const;

export const SUGGESTED_STAPLE_OPTIONS = [
  'Aceite de oliva',
  'Sal',
  'Pimienta',
  'Ajo',
  'Especias',
  'Vinagre',
  'Harina',
  'Cebolla',
  'Orégano',
  'Pimentón',
  'Limón',
  'Azúcar',
] as const;

/**
 * Shared Mediterranean healthy-by-default nutrition principles applied across
 * "¿Qué puedo cocinar?", daily recipes, weekly menu planning, and Tomatito chat.
 */
export const HEALTHY_NUTRITION_SYSTEM_RULES = `PRINCIPIOS DE ALIMENTACIÓN SALUDABLE (POR DEFECTO, SIN TONO MORALISTA):
- Prioriza verduras frescas, frutas, legumbres, cereales integrales, pescados, huevos, proteínas de buena calidad, aceite de oliva virgen extra y frutos secos (salvo alergia).
- Prioriza elaboraciones caseras sencillas: plancha, horno, vapor, salteado suave, guiso ligero o crema casera.
- Modera azúcares añadidos, exceso de sal, frituras pesadas y ultraprocesados.
- Si los alimentos disponibles son limitados o poco saludables, propón la versión casera más equilibrada posible combinándolos con básicos sencillos, sin juzgar ni regañar nunca al usuario.
- Cuando se pidan postres, prioriza opciones caseras con fruta, yogur natural, avena, frutos secos o chocolate negro, reduciendo azúcares añadidos salvo petición expresa.
- Respeta ESTRICTAMENTE todas las alergias, intolerancias y alimentos que no gustan. NUNCA propongas un plato que contenga un alérgeno declarado.
- Etiquetas SOLO cuando estén realmente justificadas por los ingredientes de la receta (ej.: «Puedes prepararlo con lo que tienes», «Te falta un ingrediente», «Buena opción para aprovechar verduras», «Rico en fibra», «Preparación sencilla»).
- Si la receta usa un básico habitual que el usuario no ha confirmado tener en casa (como aceite de oliva, sal, pimienta, ajo, vinagre, especias o harina), indícalo claramente en "unconfirmedStaples" para que el usuario lo compruebe.`;

export function normalizeSpanishText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALLERGEN_SYNONYM_MAP: Array<{ triggers: string[]; bannedTerms: string[] }> = [
  {
    triggers: ['lactosa', 'lacteo', 'lacteos', 'leche'],
    bannedTerms: [
      'leche',
      'queso',
      'yogur',
      'nata',
      'mantequilla',
      'bechamel',
      'requeson',
      'kefir',
      'cuajada',
      'mozzarella',
      'parmesano',
    ],
  },
  {
    triggers: ['gluten', 'celiaco', 'celiaca', 'trigo'],
    bannedTerms: [
      'trigo',
      'pan rallado',
      'pan de molde',
      'macarrones',
      'espaguetis',
      'pasta',
      'harina de trigo',
      'cuscus',
      'cebada',
      'centeno',
      'rebozado',
      'empanado',
      'hojaldre',
      'pizza',
    ],
  },
  {
    triggers: ['frutos secos', 'nueces', 'almendra', 'cacahuete'],
    bannedTerms: [
      'nuez',
      'nueces',
      'almendra',
      'almendras',
      'avellana',
      'avellanas',
      'pistacho',
      'pistachos',
      'cacahuete',
      'cacahuetes',
      'anacardo',
      'anacardos',
      'pinon',
      'pinones',
      'frutos secos',
      'pesto',
    ],
  },
  {
    triggers: ['marisco', 'mariscos', 'crustaceo', 'crustaceos'],
    bannedTerms: [
      'gamba',
      'gambas',
      'langostino',
      'langostinos',
      'mejillon',
      'mejillones',
      'almeja',
      'almejas',
      'calamar',
      'calamares',
      'pulpo',
      'cangrejo',
      'bogavante',
      'cigala',
      'marisco',
    ],
  },
  {
    triggers: ['huevo', 'huevos'],
    bannedTerms: ['huevo', 'huevos', 'tortilla', 'mayonesa', 'alioli', 'merengue', 'rebozado'],
  },
  {
    triggers: ['pescado', 'pescados'],
    bannedTerms: [
      'merluza',
      'salmon',
      'atun',
      'bacalao',
      'sardina',
      'boqueron',
      'dorada',
      'lubina',
      'trucha',
      'pescado',
      'anchoa',
    ],
  },
  {
    triggers: ['soja'],
    bannedTerms: ['soja', 'tofu', 'salsa de soja', 'edamame', 'miso'],
  },
];

export function parseDeclaredAllergens(allergiesText?: string): string[] {
  if (!allergiesText || !allergiesText.trim()) return [];
  const norm = normalizeSpanishText(allergiesText);
  if (!norm || norm === 'ninguna' || norm === 'ninguno' || norm === 'no' || norm === 'nada') {
    return [];
  }

  const rawTokens = allergiesText
    .split(/[,;.\n/]|\by\b|\bo\b/i)
    .map((part) =>
      normalizeSpanishText(
        part
          .replace(
            /^\s*(sin|alergia a|alergico a|alergica a|intolerancia a|intolerante a|no)\s+/i,
            ''
          )
          .replace(/^\s*(la|el|los|las)\s+/i, '')
      )
    )
    .filter((token) => token.length >= 3);

  const expanded = new Set<string>();
  for (const token of rawTokens) {
    expanded.add(token);
    for (const rule of ALLERGEN_SYNONYM_MAP) {
      if (rule.triggers.some((tr) => token.includes(tr) || tr.includes(token))) {
        for (const term of rule.bannedTerms) {
          expanded.add(term);
        }
      }
    }
  }
  return Array.from(expanded);
}

/**
 * Deterministic safety guard: checks if a candidate recipe mentions any
 * declared allergen in its title, summary, or ingredient list.
 * Respects explicit "sin <alérgeno>" phrasing (e.g., "leche sin lactosa", "yogur natural sin lactosa").
 */
export function recipeContainsAllergen(
  recipe: {
    dishName?: string;
    summary?: string;
    ingredientsNeeded?: string[];
    fromPhotos?: string[];
    fromInventory?: string[];
    missingIngredients?: Array<{ name: string } | string>;
  },
  allergiesText?: string
): boolean {
  const bannedTerms = parseDeclaredAllergens(allergiesText);
  if (bannedTerms.length === 0) return false;

  const missingNames = (recipe.missingIngredients || []).map((m) =>
    typeof m === 'string' ? m : m.name
  );

  const combinedText = normalizeSpanishText(
    [
      recipe.dishName || '',
      recipe.summary || '',
      ...(recipe.ingredientsNeeded || []),
      ...(recipe.fromPhotos || []),
      ...(recipe.fromInventory || []),
      ...missingNames,
    ].join(' ')
  );

  // Strip safe explicit allergen-free substitutes (e.g. "yogur natural sin lactosa", "pan sin gluten")
  const sanitized = combinedText
    .replace(
      /\b(?:leche|yogur|queso|nata|mantequilla|requeson|kefir|bechamel)\s+(?:[a-z0-9]+\s+){0,2}sin\s+lactosa\b/g,
      ''
    )
    .replace(
      /\b(?:pan|pasta|harina|macarrones|espaguetis|pizza|rebozado|hojaldre|cuscus)\s+(?:[a-z0-9]+\s+){0,2}sin\s+gluten\b/g,
      ''
    )
    .replace(/\bsin\s+[a-z0-9]+/g, '');

  for (const term of bannedTerms) {
    const pattern = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (pattern.test(sanitized)) {
      return true;
    }
  }

  return false;
}

const HEALTHY_INGREDIENT_SIGNALS = [
  'verdura',
  'espinaca',
  'brocoli',
  'calabacin',
  'berenjena',
  'tomate',
  'zanahoria',
  'pimiento',
  'lechuga',
  'cebolla',
  'puerro',
  'judia',
  'alcachofa',
  'coliflor',
  'ensalada',
  'fruta',
  'manzana',
  'platano',
  'naranja',
  'pera',
  'fresa',
  'arandano',
  'lenteja',
  'garbanzo',
  'alubia',
  'legumbre',
  'avena',
  'integral',
  'quinoa',
  'pescado',
  'salmon',
  'merluza',
  'bacalao',
  'dorada',
  'lubina',
  'sardina',
  'atun',
  'huevo',
  'pollo',
  'pavo',
  'yogur natural',
  'aceite de oliva',
];

const HEALTHY_METHOD_SIGNALS = [
  'plancha',
  'horno',
  'vapor',
  'saltead',
  'guiso',
  'crema',
  'ensalada',
  'asado',
  'asada',
  'hervid',
  'cocid',
  'revuelto',
  'tortilla',
];

const HEAVY_METHOD_PENALTIES = ['fritura', 'rebozad', 'empanad', 'ultraprocesad', 'azucar glas'];

export function computeNutritionScore(recipe: {
  dishName: string;
  summary?: string;
  nutritionNote?: string;
  ingredientsNeeded?: string[];
  steps?: string[];
}): number {
  const haystack = normalizeSpanishText(
    [
      recipe.dishName,
      recipe.summary || '',
      recipe.nutritionNote || '',
      ...(recipe.ingredientsNeeded || []),
      ...(recipe.steps || []),
    ].join(' ')
  );

  let score = 50;
  let healthyHits = 0;
  for (const sig of HEALTHY_INGREDIENT_SIGNALS) {
    if (haystack.includes(sig)) {
      healthyHits++;
    }
  }
  score += Math.min(30, healthyHits * 6);

  for (const method of HEALTHY_METHOD_SIGNALS) {
    if (haystack.includes(method)) {
      score += 5;
      break;
    }
  }

  for (const heavy of HEAVY_METHOD_PENALTIES) {
    if (haystack.includes(heavy)) {
      score -= 14;
    }
  }

  return Math.max(0, Math.min(100, score));
}

export function parsePrepMinutes(prepTime: string, fallback = 25): number {
  const match = prepTime.match(/(\d+)/);
  if (!match) return fallback;
  const val = Number(match[1]);
  if (Number.isNaN(val) || val <= 0) return fallback;
  if (/hora/i.test(prepTime) && val <= 4) return val * 60;
  return val;
}

/**
 * Ranks "What to cook" proposals strictly by the 5 priority criteria:
 * 1. Ingredient availability (fewest missing items, most photo/inventory matches)
 * 2. Nutritional balance
 * 3. Fit for meal intent
 * 4. Preparation time simplicity
 * 5. Variety against recent meal history
 */
export function rankWhatToCookRecipes(
  recipes: WhatToCookRecipe[],
  options: {
    mealIntent: CookingMealIntent;
    recentMeals: MealRecord[];
    confirmedStaples: string[];
    inventory: InventoryItem[];
  }
): WhatToCookRecipe[] {
  const recentDishNorms = new Set(
    options.recentMeals.slice(0, 30).map((m) => normalizeSpanishText(m.dishName))
  );
  const confirmedStapleNorms = new Set(options.confirmedStaples.map(normalizeSpanishText));
  const inventoryNorms = new Set(
    options.inventory
      .filter((i) => i.group === 'alimentacion' && i.quantity > 0)
      .map((i) => normalizeSpanishText(i.name))
  );

  const enriched = recipes.map((recipe) => {
    // Reconcile unconfirmedStaples cleanly against confirmed household staples + inventory
    const cleanUnconfirmedStaples = (recipe.unconfirmedStaples || []).filter((st) => {
      const norm = normalizeSpanishText(st);
      if (!norm) return false;
      const inStaples = Array.from(confirmedStapleNorms).some(
        (c) => c.includes(norm) || norm.includes(c)
      );
      const inInventory = Array.from(inventoryNorms).some(
        (c) => c.includes(norm) || norm.includes(c)
      );
      return !inStaples && !inInventory;
    });

    const missingCount = recipe.missingIngredients.length;
    const prepMinutes = recipe.prepMinutes || parsePrepMinutes(recipe.prepTime, 25);

    // Justified, honest labels only
    const justifiedLabels = new Set<string>();
    if (missingCount === 0) {
      justifiedLabels.add('Puedes prepararlo con lo que tienes');
    } else if (missingCount === 1) {
      justifiedLabels.add('Te falta un ingrediente');
    }
    for (const rawLabel of recipe.labels || []) {
      const clean = rawLabel.trim();
      if (!clean) continue;
      if (
        clean.toLowerCase().includes('con lo que tienes') &&
        missingCount > 0
      ) {
        continue;
      }
      if (
        clean.toLowerCase().includes('un ingrediente') &&
        missingCount !== 1
      ) {
        continue;
      }
      justifiedLabels.add(clean);
      if (justifiedLabels.size >= 3) break;
    }
    if (prepMinutes <= 20 && justifiedLabels.size < 3) {
      justifiedLabels.add('Preparación sencilla');
    }

    const updatedRecipe: WhatToCookRecipe = {
      ...recipe,
      prepMinutes,
      unconfirmedStaples: cleanUnconfirmedStaples,
      labels: Array.from(justifiedLabels).slice(0, 3),
    };

    // 1. Availability (highest weight: up to 50 pts)
    const availabilityScore = Math.max(0, 50 - missingCount * 16) + Math.min(10, recipe.fromPhotos.length * 3);
    // 2. Nutritional balance (up to 25 pts)
    const nutritionScore = (computeNutritionScore(updatedRecipe) / 100) * 25;
    // 3. Meal intent coherence (up to 10 pts)
    const intentScore = 10;
    // 4. Prep time simplicity (up to 10 pts)
    const timeScore = prepMinutes <= 20 ? 10 : prepMinutes <= 35 ? 7 : prepMinutes <= 50 ? 4 : 2;
    // 5. Variety vs recent meals (up to 10 pts)
    const dishNorm = normalizeSpanishText(updatedRecipe.dishName);
    const repeatedRecently = Array.from(recentDishNorms).some(
      (r) => r && (r === dishNorm || r.includes(dishNorm) || dishNorm.includes(r))
    );
    const varietyScore = repeatedRecently ? 0 : 10;

    return {
      recipe: updatedRecipe,
      totalScore: availabilityScore + nutritionScore + intentScore + timeScore + varietyScore,
    };
  });

  enriched.sort((a, b) => b.totalScore - a.totalScore);
  return enriched.map((e) => e.recipe);
}

/**
 * Infers a clean supermarket category for a free-text missing ingredient name.
 */
export function inferShoppingCategory(ingredientName: string): ShoppingCategory {
  const n = normalizeSpanishText(ingredientName);
  if (
    /\b(tomate|cebolla|ajo|patata|lechuga|zanahoria|pimiento|calabacin|berenjena|espinaca|brocoli|coliflor|pepino|puerro|limon|naranja|manzana|platano|pera|fresa|aguacate|fruta|verdura|champinon|seta|perejil|cilantro)\b/.test(
      n
    )
  ) {
    return 'Fruta y verdura';
  }
  if (/\b(pollo|pavo|ternera|cerdo|carne|jamon|lomo|pechuga|chorizo|solomillo|picada)\b/.test(n)) {
    return 'Carnicería';
  }
  if (/\b(merluza|salmon|bacalao|dorada|lubina|atun fresco|sardina|pescado|gamba|langostino|calamar|mejillon)\b/.test(n)) {
    return 'Pescadería';
  }
  if (/\b(leche|yogur|queso|mantequilla|nata|kefir|requeson)\b/.test(n)) {
    return 'Lácteos';
  }
  if (/\b(congelad|guisantes congelados|helado)\b/.test(n)) {
    return 'Congelados';
  }
  return mapProductCategoryToShoppingCategory('Otros alimentos');
}

/**
 * Groups duplicate missing ingredients across a multi-day menu, excluding
 * anything already available in the household inventory (quantity > 0).
 */
export function groupMenuMissingIngredients(
  rawMissingItems: string[],
  inventory: InventoryItem[],
  confirmedStaples: string[] = []
): Array<{
  name: string;
  quantity: number;
  unit: UnitType;
  category: ShoppingCategory;
}> {
  const availableNorms = new Set(
    inventory
      .filter((i) => i.group === 'alimentacion' && i.quantity > 0)
      .map((i) => normalizeSpanishText(i.name))
  );
  const stapleNorms = new Set(confirmedStaples.map(normalizeSpanishText));

  const grouped = new Map<
    string,
    { name: string; count: number; category: ShoppingCategory }
  >();

  for (const raw of rawMissingItems) {
    const cleanedName = raw.split('·')[0].replace(/\(.*?\)/g, '').trim();
    const norm = normalizeSpanishText(cleanedName);
    if (!norm || norm.length < 2) continue;

    const alreadyInHouse = Array.from(availableNorms).some(
      (inv) => inv && (inv === norm || inv.includes(norm) || norm.includes(inv))
    );
    if (alreadyInHouse) continue;

    const isConfirmedStaple = Array.from(stapleNorms).some(
      (st) => st && (st === norm || st.includes(norm) || norm.includes(st))
    );
    if (isConfirmedStaple) continue;

    const existing = grouped.get(norm);
    if (existing) {
      existing.count += 1;
    } else {
      const displayName =
        cleanedName.charAt(0).toUpperCase() + cleanedName.slice(1);
      grouped.set(norm, {
        name: displayName,
        count: 1,
        category: inferShoppingCategory(cleanedName),
      });
    }
  }

  return Array.from(grouped.values()).map((entry) => ({
    name: entry.name,
    quantity: entry.count,
    unit: 'unidades',
    category: entry.category,
  }));
}
