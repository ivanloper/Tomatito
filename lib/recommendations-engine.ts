import {
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  PurchaseHistory,
  ShoppingItem,
  WeeklyMealPlan,
  getExpiryStatus,
  getStockStatus,
} from './types';
import { resolveItemExpiry } from './shelf-life';

function getResolvedExpiryStatus(item: InventoryItem) {
  const resolved = resolveItemExpiry(item);
  return getExpiryStatus({
    quantity: item.quantity,
    expiryDate: resolved.expiryDate,
    expiryType: resolved.expiryType,
  });
}

export interface TomatitoRecommendation {
  id: string;
  kind:
    | 'expiring'
    | 'low_stock'
    | 'combine'
    | 'missing_menu'
    | 'repeated_meal'
    | 'habitual_purchase';
  urgency: 'alta' | 'media' | 'suave';
  title: string;
  description: string;
  actionLabel: string;
  actionType:
    | 'ask_tomatito'
    | 'open_meals'
    | 'open_shopping'
    | 'open_inventory_expiry'
    | 'sync_low_stock'
    | 'add_shopping_items';
  actionPrompt?: string;
  itemsToAdd?: string[];
}

interface ComboPattern {
  id: string;
  dish: string;
  keywords: string[];
  minMatches: number;
}

const KITCHEN_COMBOS: ComboPattern[] = [
  { id: 'tortilla', dish: 'Tortilla casera con ensalada', keywords: ['huevo', 'patata', 'cebolla'], minMatches: 2 },
  { id: 'pollo_verduras', dish: 'Pollo salteado con verduras', keywords: ['pollo', 'calabac', 'zanahoria', 'pimiento', 'cebolla'], minMatches: 2 },
  { id: 'pasta_tomate', dish: 'Pasta con tomate y atún', keywords: ['macarron', 'espagueti', 'pasta', 'tomate', 'atún', 'atun'], minMatches: 2 },
  { id: 'arroz_casero', dish: 'Arroz casero con verduras o pollo', keywords: ['arroz', 'pollo', 'zanahoria', 'guisante', 'calabac'], minMatches: 2 },
  { id: 'pescado_horno', dish: 'Pescado al horno con patatas', keywords: ['merluza', 'salmón', 'salmon', 'pescado', 'patata', 'limón', 'limon'], minMatches: 2 },
  { id: 'legumbres', dish: 'Guiso o ensalada de legumbres', keywords: ['lenteja', 'garbanzo', 'zanahoria', 'cebolla', 'tomate'], minMatches: 2 },
];

export function computeTomatitoRecommendations(params: {
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
  memory: HouseholdMemory | null;
}): TomatitoRecommendation[] {
  const { inventory, shoppingList, meals, weeklyPlan, purchaseHistory, memory } = params;
  const freq = memory?.proactiveFrequency || 'diaria';

  if (freq === 'desactivada') return [];

  const recs: TomatitoRecommendation[] = [];

  // 1. Expiring soon foods (never claim safe solely by date)
  const expiringSoon = inventory
    .map((item) => ({ item, expiry: getResolvedExpiryStatus(item) }))
    .filter(
      ({ expiry }) =>
        expiry.status === 'caducado' ||
        expiry.status === 'caducidad_proxima' ||
        expiry.status === 'consumo_preferente_pasado' ||
        expiry.status === 'consumo_preferente_proximo'
    )
    .sort((a, b) => (a.expiry.daysLeft ?? 99) - (b.expiry.daysLeft ?? 99));

  if (expiringSoon.length > 0) {
    const names = expiringSoon.slice(0, 3).map((e) => e.item.name);
    recs.push({
      id: 'rec_expiring',
      kind: 'expiring',
      urgency: 'alta',
      title:
        expiringSoon.length === 1
          ? `Conviene aprovechar pronto: ${names[0]}`
          : `${expiringSoon.length} alimentos convienen aprovecharse pronto`,
      description: `${names.join(', ')}. Comprueba siempre aspecto y olor antes de cocinar.`,
      actionLabel: 'Ver qué puedo cocinar',
      actionType: 'ask_tomatito',
      actionPrompt: `Propón una receta sencilla para aprovechar hoy: ${names.join(', ')}.`,
    });
  }

  // 2. Low / out-of-stock products not yet on shopping list
  const pendingNames = new Set(
    shoppingList.filter((s) => !s.purchased).map((s) => s.name.trim().toLowerCase())
  );
  const lowNotInShop = inventory.filter(
    (item) =>
      (getStockStatus(item) === 'agotado' || getStockStatus(item) === 'poco') &&
      !pendingNames.has(item.name.trim().toLowerCase())
  );

  if (lowNotInShop.length > 0) {
    const sample = lowNotInShop.slice(0, 3).map((i) => i.name);
    recs.push({
      id: 'rec_low_stock',
      kind: 'low_stock',
      urgency: 'alta',
      title:
        lowNotInShop.length === 1
          ? `Se está acabando ${sample[0]}`
          : `${lowNotInShop.length} productos se están acabando o faltan`,
      description: `${sample.join(', ')}${lowNotInShop.length > 3 ? ' y alguno más' : ''} todavía no están en tu lista de la compra.`,
      actionLabel: 'Pasar a mi compra',
      actionType: 'sync_low_stock',
    });
  }

  // If user selected 'solo_urgente', stop after urgent alerts
  if (freq === 'solo_urgente') {
    return recs.slice(0, 3);
  }

  // 3. Missing ingredients from accepted weekly menu not yet in shopping list
  const acceptedMissing: string[] = [];
  for (const plan of weeklyPlan) {
    if (plan.status === 'cocinado') continue;
    for (const ing of plan.missingIngredients || []) {
      const clean = ing.trim();
      if (clean && !pendingNames.has(clean.toLowerCase()) && !acceptedMissing.includes(clean)) {
        acceptedMissing.push(clean);
      }
    }
  }
  if (acceptedMissing.length > 0) {
    recs.push({
      id: 'rec_missing_menu',
      kind: 'missing_menu',
      urgency: 'media',
      title: `Te faltan ${acceptedMissing.length} ingredientes para el menú`,
      description: `Por ejemplo: ${acceptedMissing.slice(0, 4).join(', ')}.`,
      actionLabel: 'Añadir a la compra',
      actionType: 'add_shopping_items',
      itemsToAdd: acceptedMissing.slice(0, 12),
    });
  }

  // 4. Smart combinations with available foods
  const availableFoodNames = inventory
    .filter(
      (i) => i.group === 'alimentacion' && i.quantity > 0 && getResolvedExpiryStatus(i).status !== 'caducado'
    )
    .map((i) => i.name.toLowerCase());

  for (const combo of KITCHEN_COMBOS) {
    const matched = combo.keywords.filter((kw) =>
      availableFoodNames.some((n) => n.includes(kw))
    );
    if (matched.length >= combo.minMatches) {
      recs.push({
        id: `rec_combo_${combo.id}`,
        kind: 'combine',
        urgency: 'suave',
        title: `Puedes preparar: ${combo.dish}`,
        description: `Tienes ingredientes en casa que combinan muy bien ahora mismo.`,
        actionLabel: 'Pedir receta a Tomatito',
        actionType: 'ask_tomatito',
        actionPrompt: `Dame una receta casera fácil de ${combo.dish} usando lo que tengo en casa.`,
      });
      break;
    }
  }

  // 5. Meals repeated too frequently in the last 14 days
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 14);
  const dishCounts = new Map<string, { label: string; count: number }>();
  for (const meal of meals) {
    if (!meal.mealDate) continue;
    const d = new Date(meal.mealDate);
    if (Number.isNaN(d.getTime()) || d < cutoff) continue;
    const key = meal.dishName.trim().toLowerCase();
    const prev = dishCounts.get(key);
    dishCounts.set(key, { label: meal.dishName, count: (prev?.count || 0) + 1 });
  }
  const repeated = Array.from(dishCounts.values()).find((v) => v.count >= 2);
  if (repeated) {
    recs.push({
      id: 'rec_repeated',
      kind: 'repeated_meal',
      urgency: 'suave',
      title: `Habéis comido «${repeated.label}» ${repeated.count} veces últimamente`,
      description: 'Si os apetece variar, puedo proponeros ideas nuevas con vuestros alimentos.',
      actionLabel: 'Proponer algo distinto',
      actionType: 'ask_tomatito',
      actionPrompt: `Propón 3 cenas distintas y sencillas sin repetir ${repeated.label}.`,
    });
  }

  // 6. Habitual purchases from purchaseHistory currently missing in inventory
  const habitCounts = new Map<string, { name: string; count: number }>();
  for (const trip of purchaseHistory.slice(0, 12)) {
    for (const line of trip.itemsSummary || []) {
      const cleanName = line.split('(')[0]?.trim();
      if (!cleanName || cleanName.length < 2) continue;
      const key = cleanName.toLowerCase();
      const prev = habitCounts.get(key);
      habitCounts.set(key, { name: cleanName, count: (prev?.count || 0) + 1 });
    }
  }
  const habitualMissing = Array.from(habitCounts.values())
    .filter((h) => h.count >= 2)
    .filter((h) => {
      const key = h.name.toLowerCase();
      const inStock = inventory.some((i) => i.name.trim().toLowerCase() === key && i.quantity > 0);
      return !inStock && !pendingNames.has(key);
    })
    .slice(0, 3);

  if (habitualMissing.length > 0) {
    recs.push({
      id: 'rec_habitual',
      kind: 'habitual_purchase',
      urgency: 'suave',
      title: 'Productos habituales que ahora no tienes',
      description: `Sueles comprar ${habitualMissing.map((h) => h.name).join(', ')} y ahora mismo no constan en casa.`,
      actionLabel: 'Añadir a la compra',
      actionType: 'add_shopping_items',
      itemsToAdd: habitualMissing.map((h) => h.name),
    });
  }

  return freq === 'semanal' ? recs.slice(0, 3) : recs.slice(0, 4);
}
