export type ProductGroup = 'alimentacion' | 'hogar';

export const FOOD_CATEGORIES = [
  'Frutas',
  'Verduras',
  'Carnes',
  'Pescados',
  'Huevos',
  'Lácteos',
  'Embutidos',
  'Panadería',
  'Pasta y arroz',
  'Legumbres',
  'Conservas',
  'Bebidas',
  'Congelados',
  'Otros alimentos',
] as const;

export const HOME_CATEGORIES = [
  'Limpieza',
  'Higiene personal',
  'Papel y productos desechables',
  'Lavandería',
  'Otros productos del hogar',
] as const;

export const ALL_CATEGORIES = [...FOOD_CATEGORIES, ...HOME_CATEGORIES] as const;
export type ProductCategory = (typeof ALL_CATEGORIES)[number];

export const UNITS = [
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
export type UnitType = (typeof UNITS)[number];

export const LOCATIONS = [
  { id: 'nevera', label: 'Nevera' },
  { id: 'congelador', label: 'Congelador' },
  { id: 'despensa', label: 'Despensa' },
  { id: 'armario', label: 'Armario' },
  { id: 'otro', label: 'Otro lugar' },
] as const;
export type StorageLocation = (typeof LOCATIONS)[number]['id'];

export type ExpiryType = 'ninguna' | 'caducidad' | 'consumo_preferente';

export const SHOPPING_CATEGORIES = [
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
export type ShoppingCategory = (typeof SHOPPING_CATEGORIES)[number];

export type ImageCategory = 'carne' | 'pescado' | 'huevos' | 'cuchara';

export const DAYS_OF_WEEK = [
  { id: 'lunes', label: 'Lunes', short: 'Lun' },
  { id: 'martes', label: 'Martes', short: 'Mar' },
  { id: 'miercoles', label: 'Miércoles', short: 'Mié' },
  { id: 'jueves', label: 'Jueves', short: 'Jue' },
  { id: 'viernes', label: 'Viernes', short: 'Vie' },
  { id: 'sabado', label: 'Sábado', short: 'Sáb' },
  { id: 'domingo', label: 'Domingo', short: 'Dom' },
] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number]['id'];
export type MealSlot = 'desayuno' | 'comida' | 'cena';

export interface UserProfile {
  uid: string;
  householdId: string;
  activeHouseId?: string;
  displayName: string;
  personalNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Household {
  id: string;
  ownerId: string;
  name: string;
  slug?: string;
  city?: string;
  address?: string;
  country?: string;
  timezone?: string;
  memberName: string;
  peopleCount: number;
  dietaryPreferences: string;
  allergies: string;
  dislikedFoods: string;
  defaultLocation: string;
  repeatIntervalDays: number;
  onboardingCompleted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TomatitoStoredMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAtIso: string;
}

export interface TomatitoConversationDoc {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  messages: TomatitoStoredMessage[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryItem {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  name: string;
  category: string;
  group: ProductGroup;
  quantity: number;
  unit: UnitType;
  location: StorageLocation;
  minQuantity: number;
  purchaseDate?: string; // '' or 'YYYY-MM-DD'
  expiryDate: string; // '' or 'YYYY-MM-DD'
  expiryType: ExpiryType;
  expiryEstimated?: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MealRecord {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  dishName: string;
  mealDate: string; // YYYY-MM-DD
  mealType: MealSlot;
  mainIngredients: string[];
  servings: number;
  recipeSummary: string;
  imageCategory: ImageCategory;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WeeklyMealPlan {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  weekStart: string; // YYYY-MM-DD (Monday)
  dayOfWeek: DayOfWeek;
  slot: MealSlot;
  dishName: string;
  prepTime: string;
  servings: number;
  ingredients: string[];
  missingIngredients: string[];
  steps: string[];
  imageCategory: ImageCategory;
  status: 'pendiente' | 'aceptado' | 'cocinado';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ShoppingItem {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  name: string;
  category: ShoppingCategory;
  quantity: number;
  unit: UnitType;
  source: 'inventario' | 'receta' | 'manual';
  inventoryItemId: string;
  purchased: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReceiptTaxLine {
  ratePercent: number | null;
  baseAmount: number | null;
  vatAmount: number | null;
}

export type PurchaseRecordType = 'ticket' | 'lista';

export interface PurchaseHistory {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  recordType?: PurchaseRecordType;
  purchaseDate: string;
  purchaseTime?: string;
  itemCount: number;
  itemsSummary: string[];
  notes: string;
  storeName?: string;
  storeAddress?: string;
  registerNumber?: string;
  cashierName?: string;
  terminalId?: string;
  website?: string;
  qrCodeText?: string;
  invoiceNumber?: string;
  paymentMethod?: string;
  totalAmount?: number | null;
  taxBreakdown?: ReceiptTaxLine[];
  hasReceiptPhoto?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function isScannedTicketRecord(entry: PurchaseHistory): boolean {
  if (entry.recordType === 'ticket') return true;
  if (entry.recordType === 'lista') return false;
  if (entry.hasReceiptPhoto) return true;
  if (entry.id.startsWith('ticket_')) return true;
  if (entry.storeName && entry.storeName.trim().length > 0) return true;
  if (entry.notes && entry.notes.trim().toLowerCase().startsWith('ticket:')) return true;
  return false;
}

export interface ReceiptPhotoDoc {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  purchaseId: string;
  purchaseDate: string;
  storeName: string;
  imageDataUrl: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecipeIngredientUsage {
  name: string;
  amount: string;
  inventoryItemId?: string;
  suggestedDeductQty?: number;
  unit?: UnitType;
}

export interface RecipeSuggestion {
  dishName: string;
  prepTime: string;
  difficulty: 'Muy fácil' | 'Fácil' | 'Media';
  servings: number;
  summary: string;
  nutritionNote?: string;
  labels?: string[];
  usesExpiringItems: string[];
  availableIngredients: RecipeIngredientUsage[];
  missingIngredients: Array<{
    name: string;
    quantity: number;
    unit: UnitType;
    shoppingCategory: ShoppingCategory;
  }>;
  steps: string[];
  imageCategory: ImageCategory;
}

export type CookingMealIntent =
  | 'desayuno'
  | 'comida'
  | 'cena'
  | 'postre'
  | 'merienda'
  | 'aperitivo'
  | 'sorprendeme';

export const COOKING_MEAL_INTENTS: ReadonlyArray<{
  id: CookingMealIntent;
  label: string;
  hint: string;
}> = [
  { id: 'desayuno', label: 'Desayuno', hint: 'Para empezar el día con energía' },
  { id: 'comida', label: 'Comida', hint: 'Plato completo y equilibrado' },
  { id: 'cena', label: 'Cena', hint: 'Ligera, sencilla y digestiva' },
  { id: 'postre', label: 'Postre', hint: 'Casero, natural y rico' },
  { id: 'merienda', label: 'Merienda', hint: 'Un bocado saludable a media tarde' },
  { id: 'aperitivo', label: 'Aperitivo', hint: 'Para picar fácil y compartir' },
  { id: 'sorprendeme', label: 'Sorpréndeme', hint: 'Ideas variadas con lo que veamos' },
] as const;

export type DetectedIngredientStatus = 'identificado_claro' | 'probable' | 'no_identificado';

export interface WhatToCookDetectedItem {
  id: string;
  name: string;
  category: ProductCategory;
  group: ProductGroup;
  status: DetectedIngredientStatus;
  confidence: 'alta' | 'media' | 'baja';
  visualDescription: string;
  estimatedQuantity: number | null;
  unit: UnitType;
  location: StorageLocation;
  observations: string;
  confirmationNeeded: boolean;
}

export interface WhatToCookRecipe {
  dishName: string;
  prepTime: string;
  prepMinutes: number;
  servings: number;
  difficulty: 'Muy fácil' | 'Fácil' | 'Media';
  summary: string;
  nutritionNote: string;
  labels: string[];
  ingredientsNeeded: string[];
  fromPhotos: string[];
  fromInventory: string[];
  unconfirmedStaples: string[];
  missingIngredients: Array<{
    name: string;
    quantity: number;
    unit: UnitType;
    shoppingCategory: ShoppingCategory;
  }>;
  steps: string[];
  imageCategory: ImageCategory;
}

export interface WhatToCookAnalysisResult {
  mealIntent: CookingMealIntent;
  sceneSummary: string;
  confirmationQuestion: string;
  detectedItems: WhatToCookDetectedItem[];
  recipes: WhatToCookRecipe[];
  provider: 'anthropic' | 'gemini';
}

export interface CookingModeRecipe {
  dishName: string;
  prepTime: string;
  servings: number;
  difficulty?: string;
  summary?: string;
  nutritionNote?: string;
  ingredients: string[];
  steps: string[];
  imageCategory: ImageCategory;
  mealSlot?: MealSlot;
  planEntryId?: string;
  deductionHints?: Array<{
    name: string;
    inventoryItemId?: string;
    suggestedDeductQty?: number;
  }>;
}

export interface TomatitoHandoffContext {
  source: 'what_to_cook';
  mealIntent: CookingMealIntent;
  detectedIngredients: string[];
  proposedRecipes: Array<{
    dishName: string;
    prepTime: string;
    missingIngredients: string[];
  }>;
  focusedDishName?: string;
}

export interface SupermarketResult {
  id: string;
  name: string;
  address: string;
  location: { lat: number; lng: number };
  distanceMeters: number;
  openNow: boolean | null;
  openingHoursToday: string | null;
  weekdayDescriptions: string[];
  rating: number | null;
  userRatingCount: number | null;
  googleMapsUri: string;
  directionsUri: string;
}

export type BudgetLevel = 'economico' | 'equilibrado' | 'flexible';
export type ProactiveFrequency = 'diaria' | 'semanal' | 'solo_urgente' | 'desactivada';

export interface HouseholdMemory {
  id: string;
  householdId: string;
  ownerId: string;
  memberIds: string[];
  favoriteDishes: string[];
  dislikedDishes: string[];
  cookingStyle: string;
  stapleIngredients: string[];
  availableCookingMinutes: number;
  budgetLevel: BudgetLevel;
  menuPreferences: string;
  proactiveFrequency: ProactiveFrequency;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const DEFAULT_HOUSEHOLD_MEMORY: Omit<
  HouseholdMemory,
  'id' | 'householdId' | 'ownerId' | 'memberIds'
> = {
  favoriteDishes: [],
  dislikedDishes: [],
  cookingStyle: '',
  stapleIngredients: [],
  availableCookingMinutes: 35,
  budgetLevel: 'equilibrado',
  menuPreferences: '',
  proactiveFrequency: 'diaria',
};

export type TomatitoActionLevel = 1 | 2 | 3;

export type TomatitoMutationToolName =
  | 'add_inventory_product'
  | 'update_inventory_quantity'
  | 'remove_inventory_product'
  | 'add_shopping_item'
  | 'update_shopping_item'
  | 'complete_purchase'
  | 'transfer_purchase_to_inventory'
  | 'generate_meal_plan'
  | 'replace_meal'
  | 'mark_meal_as_cooked'
  | 'update_household_memory';

export interface TomatitoPendingAction {
  operationId: string;
  toolName: TomatitoMutationToolName;
  level: 2 | 3;
  title: string;
  confirmationPrompt: string;
  confirmButtonLabel: string;
  payload: Record<string, unknown>;
}

export type TomatitoInteractiveCard =
  | {
      type: 'expiring';
      title: string;
      items: Array<{
        id: string;
        name: string;
        quantity: number;
        unit: string;
        expiryLabel: string;
        urgent: boolean;
      }>;
      ctaLabel: string;
      ctaSection: 'comidas' | 'casa';
    }
  | {
      type: 'inventory';
      title: string;
      items: Array<{
        id: string;
        name: string;
        quantity: number;
        unit: string;
        location: string;
        stockStatus: StockStatus;
        expiryLabel?: string;
      }>;
    }
  | {
      type: 'shopping';
      title: string;
      items: Array<{
        id: string;
        name: string;
        quantity: number;
        unit: string;
        category: string;
        purchased: boolean;
      }>;
    }
  | {
      type: 'recipe';
      title: string;
      prepTime: string;
      servings: number;
      summary: string;
      ingredients: string[];
      missingIngredients: string[];
      steps: string[];
      imageCategory: ImageCategory;
    }
  | {
      type: 'summary';
      title: string;
      availableCount: number;
      lowStockCount: number;
      outOfStockCount: number;
      expiringCount: number;
      pendingShoppingCount: number;
      plannedMealsCount: number;
    };

export interface VisionDetectedProduct {
  id: string;
  name: string;
  category: ProductCategory;
  group: ProductGroup;
  quantity: number | null;
  quantitySource: 'leido' | 'estimado' | 'desconocido';
  unit: UnitType;
  location: StorageLocation;
  brand: string;
  expiryDate: string;
  expiryType: ExpiryType;
  expirySource: 'leido' | 'desconocido';
  confidence: 'alta' | 'media' | 'baja';
  notes: string;
  selected: boolean;
}

export interface VisionTicketItem {
  id: string;
  rawLabel: string;
  matchedName: string;
  matchedInventoryId: string;
  category: ProductCategory;
  group: ProductGroup;
  quantity: number;
  unit: UnitType;
  location: StorageLocation;
  unitPrice: number | null;
  lineTotal: number | null;
  confidence: 'alta' | 'media' | 'baja';
  needsReview: boolean;
  selected: boolean;
}

export interface VisionTicketResult {
  storeName: string;
  storeAddress: string;
  purchaseDate: string;
  purchaseTime: string;
  registerNumber: string;
  cashierName: string;
  terminalId: string;
  website: string;
  qrCodeText: string;
  invoiceNumber: string;
  paymentMethod: string;
  totalAmount: number | null;
  taxBreakdown: ReceiptTaxLine[];
  currency: string;
  items: VisionTicketItem[];
}

export type StockStatus = 'disponible' | 'poco' | 'agotado';
export type ExpiryAlertStatus =
  | 'ninguna'
  | 'caducado'
  | 'caducidad_proxima'
  | 'consumo_preferente_pasado'
  | 'consumo_preferente_proximo'
  | 'ok';

export function getStockStatus(item: Pick<InventoryItem, 'quantity' | 'minQuantity'>): StockStatus {
  if (item.quantity <= 0) return 'agotado';
  if (item.quantity <= item.minQuantity) return 'poco';
  return 'disponible';
}

export function getDaysUntilExpiry(expiryDate: string): number | null {
  if (!expiryDate || expiryDate.length !== 10) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const parts = expiryDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function getExpiryStatus(item: Pick<InventoryItem, 'expiryDate' | 'expiryType' | 'quantity'>): {
  status: ExpiryAlertStatus;
  daysLeft: number | null;
  label: string;
} {
  if (item.quantity <= 0 || item.expiryType === 'ninguna' || !item.expiryDate) {
    return { status: 'ninguna', daysLeft: null, label: '' };
  }
  const daysLeft = getDaysUntilExpiry(item.expiryDate);
  if (daysLeft === null) return { status: 'ninguna', daysLeft: null, label: '' };

  if (item.expiryType === 'caducidad') {
    if (daysLeft < 0) {
      return { status: 'caducado', daysLeft, label: 'Fecha de caducidad pasada · No usar' };
    }
    if (daysLeft === 0) {
      return { status: 'caducidad_proxima', daysLeft, label: 'Caduca hoy · Revisar antes de usar' };
    }
    if (daysLeft <= 4) {
      return {
        status: 'caducidad_proxima',
        daysLeft,
        label: `Caduca en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`,
      };
    }
    return { status: 'ok', daysLeft, label: '' };
  }

  // consumo_preferente
  if (daysLeft < 0) {
    return {
      status: 'consumo_preferente_pasado',
      daysLeft,
      label: 'Consumo preferente pasado · Revisar estado',
    };
  }
  if (daysLeft <= 7) {
    return {
      status: 'consumo_preferente_proximo',
      daysLeft,
      label:
        daysLeft === 0
          ? 'Consumo preferente hoy · Conviene aprovechar'
          : `Consumo preferente en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`,
    };
  }
  return { status: 'ok', daysLeft, label: '' };
}

export function getRecipeImagePath(
  category: ImageCategory,
  dishName?: string,
  mealSlot?: string
): string {
  const hint = `${dishName || ''} ${mealSlot || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (
    mealSlot === 'desayuno' ||
    mealSlot === 'merienda' ||
    /\b(desayuno|tostada|yogur|avena|porridge|batido|smoothie|bol de fruta|pan con tomate)\b/.test(
      hint
    )
  ) {
    return '/images/recipe-desayuno.jpg';
  }

  if (
    mealSlot === 'postre' ||
    /\b(postre|compota|manzana asada|pera asada|crumble|bizcocho|natillas|flan|macedonia|tarta|mousse)\b/.test(
      hint
    )
  ) {
    return '/images/recipe-postre.jpg';
  }

  if (
    /\b(verdura|ensalada|calabacin|berenjena|pimiento|garbanzo|salteado|pisto|brocoli|coliflor|espinaca|asada|parrillada|hummus|quinoa)\b/.test(
      hint
    )
  ) {
    return '/images/recipe-verduras.jpg';
  }

  switch (category) {
    case 'pescado':
      return '/images/recipe-pescado.jpg';
    case 'huevos':
      return '/images/recipe-huevos.jpg';
    case 'cuchara':
      return '/images/recipe-cuchara.jpg';
    case 'carne':
    default:
      return '/images/recipe-carne.jpg';
  }
}

export function mapProductCategoryToShoppingCategory(category: string): ShoppingCategory {
  if (category === 'Frutas' || category === 'Verduras') return 'Fruta y verdura';
  if (category === 'Carnes' || category === 'Embutidos') return 'Carnicería';
  if (category === 'Pescados') return 'Pescadería';
  if (category === 'Lácteos') return 'Lácteos';
  if (category === 'Congelados') return 'Congelados';
  if (category === 'Limpieza' || category === 'Lavandería' || category === 'Papel y productos desechables') {
    return 'Limpieza';
  }
  if (category === 'Higiene personal') return 'Higiene';
  if (
    category === 'Huevos' ||
    category === 'Panadería' ||
    category === 'Pasta y arroz' ||
    category === 'Legumbres' ||
    category === 'Conservas' ||
    category === 'Bebidas' ||
    category === 'Otros alimentos'
  ) {
    return 'Despensa';
  }
  return 'Otros';
}

export function mapShoppingCategoryToInventoryDefaults(category: ShoppingCategory): {
  category: ProductCategory;
  group: ProductGroup;
  location: StorageLocation;
} {
  switch (category) {
    case 'Fruta y verdura':
      return { category: 'Verduras', group: 'alimentacion', location: 'nevera' };
    case 'Carnicería':
      return { category: 'Carnes', group: 'alimentacion', location: 'nevera' };
    case 'Pescadería':
      return { category: 'Pescados', group: 'alimentacion', location: 'nevera' };
    case 'Lácteos':
      return { category: 'Lácteos', group: 'alimentacion', location: 'nevera' };
    case 'Congelados':
      return { category: 'Congelados', group: 'alimentacion', location: 'congelador' };
    case 'Limpieza':
      return { category: 'Limpieza', group: 'hogar', location: 'armario' };
    case 'Higiene':
      return { category: 'Higiene personal', group: 'hogar', location: 'armario' };
    case 'Despensa':
      return { category: 'Otros alimentos', group: 'alimentacion', location: 'despensa' };
    default:
      return { category: 'Otros productos del hogar', group: 'hogar', location: 'armario' };
  }
}

export function getLocationLabel(location: StorageLocation): string {
  return LOCATIONS.find((l) => l.id === location)?.label ?? 'Otro lugar';
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentWeekMondayISO(): string {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const d = String(monday.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatSpanishDate(iso: string): string {
  if (!iso || iso.length !== 10) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export interface CommonProductTemplate {
  name: string;
  category: ProductCategory;
  group: ProductGroup;
  defaultQty: number;
  minQty: number;
  unit: UnitType;
  location: StorageLocation;
  expiryType: ExpiryType;
}

export const COMMON_PRODUCTS: CommonProductTemplate[] = [
  // Frutas y Verduras
  { name: 'Manzanas', category: 'Frutas', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Plátanos', category: 'Frutas', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'unidades', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Naranjas', category: 'Frutas', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Patatas', category: 'Verduras', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'kilogramos', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Cebollas', category: 'Verduras', group: 'alimentacion', defaultQty: 4, minQty: 2, unit: 'unidades', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Tomates', category: 'Verduras', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Zanahorias', category: 'Verduras', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'paquetes', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Ajos', category: 'Verduras', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'unidades', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Calabacín', category: 'Verduras', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Lechuga', category: 'Verduras', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'unidades', location: 'nevera', expiryType: 'caducidad' },

  // Proteínas y Lácteos
  { name: 'Pechuga de pollo', category: 'Carnes', group: 'alimentacion', defaultQty: 500, minQty: 250, unit: 'gramos', location: 'nevera', expiryType: 'caducidad' },
  { name: 'Carne picada', category: 'Carnes', group: 'alimentacion', defaultQty: 500, minQty: 250, unit: 'gramos', location: 'nevera', expiryType: 'caducidad' },
  { name: 'Merluza', category: 'Pescados', group: 'alimentacion', defaultQty: 4, minQty: 2, unit: 'unidades', location: 'congelador', expiryType: 'consumo_preferente' },
  { name: 'Salmón', category: 'Pescados', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'unidades', location: 'nevera', expiryType: 'caducidad' },
  { name: 'Huevos', category: 'Huevos', group: 'alimentacion', defaultQty: 12, minQty: 4, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Leche', category: 'Lácteos', group: 'alimentacion', defaultQty: 4, minQty: 2, unit: 'litros', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Yogures naturales', category: 'Lácteos', group: 'alimentacion', defaultQty: 4, minQty: 2, unit: 'unidades', location: 'nevera', expiryType: 'consumo_preferente' },
  { name: 'Queso fresco', category: 'Lácteos', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'paquetes', location: 'nevera', expiryType: 'caducidad' },
  { name: 'Jamón cocido', category: 'Embutidos', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'paquetes', location: 'nevera', expiryType: 'caducidad' },

  // Despensa
  { name: 'Pan de molde', category: 'Panadería', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'paquetes', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Arroz', category: 'Pasta y arroz', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'kilogramos', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Macarrones', category: 'Pasta y arroz', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'paquetes', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Lentejas', category: 'Legumbres', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'kilogramos', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Garbanzos cocidos', category: 'Legumbres', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'botes', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Tomate frito', category: 'Conservas', group: 'alimentacion', defaultQty: 2, minQty: 1, unit: 'botes', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Atún en conserva', category: 'Conservas', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'botes', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Aceite de oliva', category: 'Otros alimentos', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'litros', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Agua mineral', category: 'Bebidas', group: 'alimentacion', defaultQty: 6, minQty: 2, unit: 'botellas', location: 'despensa', expiryType: 'consumo_preferente' },
  { name: 'Guisantes congelados', category: 'Congelados', group: 'alimentacion', defaultQty: 1, minQty: 1, unit: 'paquetes', location: 'congelador', expiryType: 'consumo_preferente' },

  // Hogar
  { name: 'Lavavajillas a mano', category: 'Limpieza', group: 'hogar', defaultQty: 1, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Fregasuelos', category: 'Limpieza', group: 'hogar', defaultQty: 1, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Detergente ropa', category: 'Lavandería', group: 'hogar', defaultQty: 1, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Suavizante', category: 'Lavandería', group: 'hogar', defaultQty: 1, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Papel higiénico', category: 'Papel y productos desechables', group: 'hogar', defaultQty: 12, minQty: 4, unit: 'unidades', location: 'armario', expiryType: 'ninguna' },
  { name: 'Servilletas de papel', category: 'Papel y productos desechables', group: 'hogar', defaultQty: 2, minQty: 1, unit: 'paquetes', location: 'despensa', expiryType: 'ninguna' },
  { name: 'Gel de ducha', category: 'Higiene personal', group: 'hogar', defaultQty: 2, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Champú', category: 'Higiene personal', group: 'hogar', defaultQty: 1, minQty: 1, unit: 'botellas', location: 'armario', expiryType: 'ninguna' },
  { name: 'Pasta de dientes', category: 'Higiene personal', group: 'hogar', defaultQty: 2, minQty: 1, unit: 'unidades', location: 'armario', expiryType: 'ninguna' },
  { name: 'Bolsas de basura', category: 'Otros productos del hogar', group: 'hogar', defaultQty: 2, minQty: 1, unit: 'paquetes', location: 'armario', expiryType: 'ninguna' },
];
