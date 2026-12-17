import crypto from 'crypto';
import type { Tool } from '@anthropic-ai/sdk/resources/messages/messages';
import {
  ALL_CATEGORIES,
  DAYS_OF_WEEK,
  DayOfWeek,
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  MealSlot,
  ProductCategory,
  ProductGroup,
  PurchaseHistory,
  SHOPPING_CATEGORIES,
  ShoppingCategory,
  ShoppingItem,
  StorageLocation,
  TomatitoInteractiveCard,
  TomatitoMutationToolName,
  TomatitoPendingAction,
  UNITS,
  UnitType,
  WeeklyMealPlan,
  getExpiryStatus,
  getLocationLabel,
  getStockStatus,
  mapProductCategoryToShoppingCategory,
} from './types';
import { resolveItemExpiry } from './shelf-life';

function getResolvedExpiry(item: InventoryItem) {
  const resolved = resolveItemExpiry(item);
  return {
    resolved,
    status: getExpiryStatus({
      quantity: item.quantity,
      expiryDate: resolved.expiryDate,
      expiryType: resolved.expiryType,
    }),
  };
}

export interface HouseholdSnapshot {
  household: Partial<Household>;
  memory: HouseholdMemory | null;
  personalNotes?: string;
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
}

const VALID_UNITS = new Set<string>(UNITS);
const VALID_LOCATIONS = new Set<string>(['nevera', 'congelador', 'despensa', 'armario', 'otro']);
const VALID_CATEGORIES = new Set<string>(ALL_CATEGORIES);
const VALID_SHOPPING_CATEGORIES = new Set<string>(SHOPPING_CATEGORIES);
const VALID_DAYS = new Set<string>(DAYS_OF_WEEK.map((d) => d.id));
const VALID_SLOTS = new Set<string>(['desayuno', 'comida', 'cena']);
const HOME_CATS = new Set<string>([
  'Limpieza',
  'Higiene personal',
  'Papel y productos desechables',
  'Lavandería',
  'Otros productos del hogar',
]);

function str(val: unknown, max = 120): string {
  return typeof val === 'string' ? val.trim().slice(0, max) : '';
}

function num(val: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(val);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed * 100) / 100));
}

function normalizeUnit(val: unknown): UnitType {
  const s = str(val, 30).toLowerCase();
  if (VALID_UNITS.has(s)) return s as UnitType;
  if (s.includes('litro') || s === 'l') return 'litros';
  if (s.includes('ml') || s.includes('mililitro')) return 'mililitros';
  if (s.includes('kilo') || s === 'kg') return 'kilogramos';
  if (s.includes('gramo') || s === 'g' || s === 'gr') return 'gramos';
  if (s.includes('botella')) return 'botellas';
  if (s.includes('bote') || s.includes('lata') || s.includes('tarro')) return 'botes';
  if (s.includes('paquete') || s.includes('bolsa') || s.includes('bandeja')) return 'paquetes';
  if (s.includes('caja') || s.includes('docena') || s.includes('carton') || s.includes('cartón')) return 'cajas';
  return 'unidades';
}

function normalizeLocation(val: unknown): StorageLocation {
  const s = str(val, 30).toLowerCase();
  if (VALID_LOCATIONS.has(s)) return s as StorageLocation;
  if (s.includes('frigo') || s.includes('nevera')) return 'nevera';
  if (s.includes('congel')) return 'congelador';
  if (s.includes('armario') || s.includes('baño') || s.includes('limpieza')) return 'armario';
  return 'despensa';
}

function normalizeCategory(val: unknown): { category: ProductCategory; group: ProductGroup } {
  const s = str(val, 50);
  if (VALID_CATEGORIES.has(s)) {
    return {
      category: s as ProductCategory,
      group: HOME_CATS.has(s) ? 'hogar' : 'alimentacion',
    };
  }
  const low = s.toLowerCase();
  if (low.includes('fruta')) return { category: 'Frutas', group: 'alimentacion' };
  if (low.includes('verdur') || low.includes('hortal')) return { category: 'Verduras', group: 'alimentacion' };
  if (low.includes('carn')) return { category: 'Carnes', group: 'alimentacion' };
  if (low.includes('pesc') || low.includes('marisc')) return { category: 'Pescados', group: 'alimentacion' };
  if (low.includes('huevo')) return { category: 'Huevos', group: 'alimentacion' };
  if (low.includes('láct') || low.includes('lact') || low.includes('leche') || low.includes('queso') || low.includes('yogur')) {
    return { category: 'Lácteos', group: 'alimentacion' };
  }
  if (low.includes('embut') || low.includes('jamón') || low.includes('jamon')) return { category: 'Embutidos', group: 'alimentacion' };
  if (low.includes('pan')) return { category: 'Panadería', group: 'alimentacion' };
  if (low.includes('pasta') || low.includes('arroz')) return { category: 'Pasta y arroz', group: 'alimentacion' };
  if (low.includes('legumb')) return { category: 'Legumbres', group: 'alimentacion' };
  if (low.includes('conserv') || low.includes('lata')) return { category: 'Conservas', group: 'alimentacion' };
  if (low.includes('bebid') || low.includes('agua')) return { category: 'Bebidas', group: 'alimentacion' };
  if (low.includes('congel')) return { category: 'Congelados', group: 'alimentacion' };
  if (low.includes('limpiez')) return { category: 'Limpieza', group: 'hogar' };
  if (low.includes('higien')) return { category: 'Higiene personal', group: 'hogar' };
  if (low.includes('papel')) return { category: 'Papel y productos desechables', group: 'hogar' };
  if (low.includes('lavand') || low.includes('deterg')) return { category: 'Lavandería', group: 'hogar' };
  return { category: 'Otros alimentos', group: 'alimentacion' };
}

function normalizeShoppingCategory(val: unknown, fallbackProductCategory?: string): ShoppingCategory {
  const s = str(val, 40);
  if (VALID_SHOPPING_CATEGORIES.has(s)) return s as ShoppingCategory;
  if (fallbackProductCategory) return mapProductCategoryToShoppingCategory(fallbackProductCategory);
  return 'Despensa';
}

// ---------------------------------------------------------------------------
// Strict Tool Definitions for Claude Messages API
// ---------------------------------------------------------------------------
export const TOMATITO_TOOLS: Tool[] = [
  // ---- INVENTARIO ----
  {
    name: 'get_home_inventory',
    description:
      'Consulta los productos disponibles en casa con cantidades, ubicaciones y caducidades. Permite filtrar por ubicación, grupo o estado de stock.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        location: {
          type: 'string',
          enum: ['todas', 'nevera', 'congelador', 'despensa', 'armario', 'otro'],
        },
        group: {
          type: 'string',
          enum: ['todos', 'alimentacion', 'hogar'],
        },
        stockStatus: {
          type: 'string',
          enum: ['todos', 'disponible', 'poco', 'agotado'],
        },
      },
      required: [],
    },
  },
  {
    name: 'search_home_products',
    description: 'Busca productos concretos en casa por nombre o categoría.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Nombre o palabra clave del producto a buscar.' },
        category: { type: 'string', description: 'Categoría opcional.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'add_inventory_product',
    description:
      'Propone añadir un producto nuevo al inventario de casa (Nivel 2: requiere confirmación del usuario antes de guardarse).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        quantity: { type: 'number' },
        unit: { type: 'string', enum: [...UNITS] },
        category: { type: 'string', enum: [...ALL_CATEGORIES] },
        location: { type: 'string', enum: ['nevera', 'congelador', 'despensa', 'armario', 'otro'] },
        expiryDate: { type: 'string', description: 'YYYY-MM-DD si el usuario la indicó; cadena vacía si no.' },
        expiryType: { type: 'string', enum: ['ninguna', 'caducidad', 'consumo_preferente'] },
        notes: { type: 'string' },
      },
      required: ['name', 'quantity', 'unit'],
    },
  },
  {
    name: 'update_inventory_quantity',
    description:
      'Propone modificar la cantidad de un producto ya existente en casa (Nivel 2: requiere confirmación del usuario).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        productName: { type: 'string' },
        inventoryItemId: { type: 'string' },
        newQuantity: { type: 'number', description: 'Nueva cantidad total deseada (>= 0).' },
      },
      required: ['productName', 'newQuantity'],
    },
  },
  {
    name: 'remove_inventory_product',
    description:
      'Propone eliminar un producto del inventario (Nivel 3: acción sensible que exige confirmación explícita del usuario).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        productName: { type: 'string' },
        inventoryItemId: { type: 'string' },
      },
      required: ['productName'],
    },
  },

  // ---- COMPRA ----
  {
    name: 'get_shopping_list',
    description: 'Consulta la lista de la compra pendiente (y opcionalmente los productos ya marcados como comprados).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        includePurchased: { type: 'boolean' },
      },
      required: [],
    },
  },
  {
    name: 'add_shopping_item',
    description:
      'Propone añadir uno o varios productos a la lista de la compra (Nivel 2: requiere confirmación sencilla).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string' },
              quantity: { type: 'number' },
              unit: { type: 'string', enum: [...UNITS] },
              category: { type: 'string', enum: [...SHOPPING_CATEGORIES] },
              notes: { type: 'string' },
            },
            required: ['name', 'quantity', 'unit'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'update_shopping_item',
    description:
      'Propone modificar la cantidad o el estado (comprado/pendiente) de un producto en la lista de la compra (Nivel 2).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        itemName: { type: 'string' },
        shoppingItemId: { type: 'string' },
        quantity: { type: 'number' },
        purchased: { type: 'boolean' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'complete_purchase',
    description:
      'Propone cerrar la compra actual archivando en historial los productos marcados como comprados (Nivel 2).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        notes: { type: 'string' },
      },
      required: [],
    },
  },
  {
    name: 'transfer_purchase_to_inventory',
    description:
      'Propone incorporar productos comprados (o recién comprados por el usuario) al inventario de casa (Nivel 2).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        itemNames: {
          type: 'array',
          items: { type: 'string' },
          description: 'Nombres concretos a pasar al inventario, o vacío para pasar los marcados como comprados.',
        },
      },
      required: [],
    },
  },

  // ---- COCINA ----
  {
    name: 'get_recent_meals',
    description: 'Consulta las comidas preparadas recientemente para evitar repetir platos.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        days: { type: 'number', description: 'Número de días hacia atrás (por defecto 14).' },
      },
      required: [],
    },
  },
  {
    name: 'get_user_preferences',
    description:
      'Consulta preferencias del hogar, alergias, alimentos que no gustan, platos favoritos y tiempo disponible de cocina.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
  },
  {
    name: 'generate_meal_plan',
    description:
      'Propone guardar un menú personalizado de 1 a 7 días con desayunos/comidas/cenas (Nivel 2: requiere confirmación antes de guardarlo).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        daysCount: { type: 'number', description: 'De 1 a 7 días.' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              dayOfWeek: {
                type: 'string',
                enum: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'],
              },
              slot: { type: 'string', enum: ['desayuno', 'comida', 'cena'] },
              dishName: { type: 'string' },
              prepTime: { type: 'string' },
              ingredients: { type: 'array', items: { type: 'string' } },
              missingIngredients: { type: 'array', items: { type: 'string' } },
              steps: { type: 'array', items: { type: 'string' } },
              imageCategory: { type: 'string', enum: ['carne', 'pescado', 'huevos', 'cuchara'] },
            },
            required: ['dayOfWeek', 'slot', 'dishName', 'prepTime', 'ingredients', 'missingIngredients', 'steps', 'imageCategory'],
          },
        },
      },
      required: ['daysCount', 'entries'],
    },
  },
  {
    name: 'get_recipe_details',
    description: 'Consulta los detalles de una receta ya planificada o registrada recientemente en el hogar.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dishName: { type: 'string' },
      },
      required: ['dishName'],
    },
  },
  {
    name: 'replace_meal',
    description:
      'Propone cambiar una única comida del menú semanal sin modificar el resto del menú (Nivel 2).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dayOfWeek: {
          type: 'string',
          enum: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'],
        },
        slot: { type: 'string', enum: ['desayuno', 'comida', 'cena'] },
        newDishName: { type: 'string' },
        prepTime: { type: 'string' },
        ingredients: { type: 'array', items: { type: 'string' } },
        missingIngredients: { type: 'array', items: { type: 'string' } },
        steps: { type: 'array', items: { type: 'string' } },
        imageCategory: { type: 'string', enum: ['carne', 'pescado', 'huevos', 'cuchara'] },
      },
      required: ['dayOfWeek', 'slot', 'newDishName', 'prepTime', 'ingredients', 'missingIngredients', 'steps', 'imageCategory'],
    },
  },
  {
    name: 'mark_meal_as_cooked',
    description:
      'Propone registrar una comida preparada y descontar opcionalmente los ingredientes usados (Nivel 2: nunca descuenta sin confirmación).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dishName: { type: 'string' },
        mealType: { type: 'string', enum: ['desayuno', 'comida', 'cena'] },
        servings: { type: 'number' },
        ingredientsUsed: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              productName: { type: 'string' },
              deductQuantity: { type: 'number' },
            },
            required: ['productName', 'deductQuantity'],
          },
        },
      },
      required: ['dishName', 'mealType'],
    },
  },

  // ---- EXPIRACIÓN ----
  {
    name: 'get_expiring_products',
    description: 'Consulta los alimentos próximos a caducar o con consumo preferente cercano.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
  },
  {
    name: 'suggest_food_usage',
    description:
      'Recupera alimentos próximos a caducar y disponibles junto a las preferencias para proponer recetas de aprovechamiento.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        focusIngredient: { type: 'string', description: 'Ingrediente opcional a priorizar.' },
      },
      required: [],
    },
  },

  // ---- GENERAL & MEMORIA ----
  {
    name: 'get_home_summary',
    description: 'Consulta un resumen general del estado de la casa: inventario, caducidades, lista de compra y menú.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
  },
  {
    name: 'update_household_memory',
    description:
      'Propone guardar en la memoria compartida del hogar un plato favorito, plato que no gusta, ingrediente habitual o preferencia de cocina (Nivel 2/3: requiere confirmación explícita; NUNCA inferir alergias sin confirmación).',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        addFavoriteDish: { type: 'string' },
        addDislikedDish: { type: 'string' },
        addStapleIngredient: { type: 'string' },
        cookingStyle: { type: 'string' },
        availableCookingMinutes: { type: 'number' },
        budgetLevel: { type: 'string', enum: ['economico', 'equilibrado', 'flexible'] },
        menuPreferences: { type: 'string' },
      },
      required: [],
    },
  },
];

// ---------------------------------------------------------------------------
// Server-side Idempotency & Operation Approval Store (per authorized user)
// ---------------------------------------------------------------------------
interface StoredOperation {
  action: TomatitoPendingAction;
  userEmail: string;
  householdId: string;
  createdAt: number;
  executed: boolean;
}

const PENDING_OPERATIONS = new Map<string, StoredOperation>();
const OPERATION_TTL_MS = 20 * 60 * 1000;

function cleanupExpiredOperations(): void {
  const now = Date.now();
  for (const [id, op] of PENDING_OPERATIONS.entries()) {
    if (now - op.createdAt > OPERATION_TTL_MS) {
      PENDING_OPERATIONS.delete(id);
    }
  }
}

export function registerPendingOperation(
  userEmail: string,
  householdId: string,
  action: TomatitoPendingAction
): TomatitoPendingAction {
  cleanupExpiredOperations();
  PENDING_OPERATIONS.set(action.operationId, {
    action,
    userEmail,
    householdId: householdId || 'casa_principal',
    createdAt: Date.now(),
    executed: false,
  });
  return action;
}

export function consumePendingOperation(
  userEmail: string,
  operationId: string,
  expectedHouseholdId?: string
):
  | { ok: true; action: TomatitoPendingAction; householdId: string }
  | { ok: false; status: number; error: string } {
  cleanupExpiredOperations();
  const record = PENDING_OPERATIONS.get(operationId);
  if (!record) {
    return {
      ok: false,
      status: 404,
      error: 'Esta confirmación ha caducado. Pídeselo de nuevo a Tomatito.',
    };
  }
  if (record.userEmail !== userEmail) {
    return {
      ok: false,
      status: 403,
      error: 'No tienes permiso para confirmar esta operación.',
    };
  }
  if (expectedHouseholdId && record.householdId !== expectedHouseholdId) {
    return {
      ok: false,
      status: 409,
      error:
        'Has cambiado de casa desde que se propuso esta acción. Vuelve a pedirla en la casa actual para evitar mezclar datos.',
    };
  }
  if (record.executed) {
    return {
      ok: false,
      status: 409,
      error: 'Esta acción ya se ha guardado anteriormente.',
    };
  }
  record.executed = true;
  return { ok: true, action: record.action, householdId: record.householdId };
}

function makeOperationId(): string {
  return `op_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

// ---------------------------------------------------------------------------
// Tool Execution Router (Level 1 executes immediately; Level 2/3 builds
// zero-trust validated confirmation proposals — NEVER mutates DB blindly)
// ---------------------------------------------------------------------------
export interface ToolExecutionOutput {
  toolResultJson: string;
  card?: TomatitoInteractiveCard;
  pendingAction?: TomatitoPendingAction;
}

export function executeTomatitoTool(
  toolName: string,
  rawInput: Record<string, unknown>,
  snapshot: HouseholdSnapshot,
  userEmail: string
): ToolExecutionOutput {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const { household, memory, inventory, shoppingList, meals, weeklyPlan } = snapshot;
  const activeHouseholdId =
    typeof household.id === 'string' && household.id.trim()
      ? household.id.trim()
      : 'casa_principal';

  // =========================================================================
  // LEVEL 1: DIRECT READ-ONLY QUERIES
  // =========================================================================
  if (toolName === 'get_home_inventory') {
    const loc = str(input.location, 20) || 'todas';
    const grp = str(input.group, 20) || 'todos';
    const stock = str(input.stockStatus, 20) || 'todos';

    const filtered = inventory
      .filter((item) => {
        if (loc !== 'todas' && item.location !== loc) return false;
        if (grp !== 'todos' && item.group !== grp) return false;
        if (stock !== 'todos' && getStockStatus(item) !== stock) return false;
        return true;
      })
      .slice(0, 40);

    const card: TomatitoInteractiveCard | undefined =
      filtered.length > 0
        ? {
            type: 'inventory',
            title:
              loc !== 'todas'
                ? `En tu ${getLocationLabel(loc as StorageLocation).toLowerCase()} (${filtered.length})`
                : `Productos en casa (${filtered.length})`,
            items: filtered.slice(0, 8).map((i) => ({
              id: i.id,
              name: i.name,
              quantity: i.quantity,
              unit: i.unit,
              location: getLocationLabel(i.location),
              stockStatus: getStockStatus(i),
              expiryLabel: getResolvedExpiry(i).status.label || undefined,
            })),
          }
        : undefined;

    return {
      toolResultJson: JSON.stringify({
        total: filtered.length,
        items: filtered.map((i) => {
          const { resolved } = getResolvedExpiry(i);
          return {
            id: i.id,
            name: i.name,
            quantity: i.quantity,
            unit: i.unit,
            location: i.location,
            category: i.category,
            stock: getStockStatus(i),
            expiry: resolved.expiryDate ? `${resolved.expiryType}:${resolved.expiryDate}` : 'sin fecha',
          };
        }),
      }),
      card,
    };
  }

  if (toolName === 'search_home_products') {
    const q = str(input.query, 80).toLowerCase();
    const cat = str(input.category, 50).toLowerCase();
    const matches = inventory
      .filter((i) => {
        const textMatch =
          !q ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q) ||
          i.notes.toLowerCase().includes(q);
        const catMatch = !cat || i.category.toLowerCase().includes(cat);
        return textMatch && catMatch;
      })
      .slice(0, 20);

    const card: TomatitoInteractiveCard | undefined =
      matches.length > 0
        ? {
            type: 'inventory',
            title: `Resultados para «${str(input.query, 40)}»`,
            items: matches.slice(0, 6).map((i) => ({
              id: i.id,
              name: i.name,
              quantity: i.quantity,
              unit: i.unit,
              location: getLocationLabel(i.location),
              stockStatus: getStockStatus(i),
              expiryLabel: getResolvedExpiry(i).status.label || undefined,
            })),
          }
        : undefined;

    return {
      toolResultJson: JSON.stringify({
        query: q,
        found: matches.length,
        items: matches.map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          unit: i.unit,
          location: i.location,
          stock: getStockStatus(i),
          expiryLabel: getResolvedExpiry(i).status.label,
        })),
      }),
      card,
    };
  }

  if (toolName === 'get_shopping_list') {
    const includePurchased = Boolean(input.includePurchased);
    const items = shoppingList
      .filter((s) => (includePurchased ? true : !s.purchased))
      .slice(0, 40);

    const card: TomatitoInteractiveCard | undefined =
      items.length > 0
        ? {
            type: 'shopping',
            title: `Lista de la compra (${items.length})`,
            items: items.slice(0, 8).map((s) => ({
              id: s.id,
              name: s.name,
              quantity: s.quantity,
              unit: s.unit,
              category: s.category,
              purchased: s.purchased,
            })),
          }
        : undefined;

    return {
      toolResultJson: JSON.stringify({
        total: items.length,
        items: items.map((s) => ({
          id: s.id,
          name: s.name,
          quantity: s.quantity,
          unit: s.unit,
          category: s.category,
          purchased: s.purchased,
        })),
      }),
      card,
    };
  }

  if (toolName === 'get_recent_meals') {
    const days = num(input.days, 1, 90, household.repeatIntervalDays || 14);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const recent = meals
      .filter((m) => m.mealDate && new Date(m.mealDate) >= cutoff)
      .sort((a, b) => b.mealDate.localeCompare(a.mealDate))
      .slice(0, 20);

    return {
      toolResultJson: JSON.stringify({
        days,
        count: recent.length,
        meals: recent.map((m) => ({
          dishName: m.dishName,
          mealDate: m.mealDate,
          mealType: m.mealType,
          mainIngredients: m.mainIngredients,
        })),
      }),
    };
  }

  if (toolName === 'get_user_preferences') {
    return {
      toolResultJson: JSON.stringify({
        householdName: household.name || 'Mi Casa',
        memberName: household.memberName || '',
        peopleCount: household.peopleCount || 2,
        dietaryPreferences: household.dietaryPreferences || '',
        allergies: household.allergies || 'Ninguna',
        dislikedFoods: household.dislikedFoods || 'Ninguno',
        repeatIntervalDays: household.repeatIntervalDays || 14,
        memory: memory
          ? {
              favoriteDishes: memory.favoriteDishes,
              dislikedDishes: memory.dislikedDishes,
              cookingStyle: memory.cookingStyle,
              stapleIngredients: memory.stapleIngredients,
              availableCookingMinutes: memory.availableCookingMinutes,
              budgetLevel: memory.budgetLevel,
              menuPreferences: memory.menuPreferences,
            }
          : null,
      }),
    };
  }

  if (toolName === 'get_recipe_details') {
    const q = str(input.dishName, 100).toLowerCase();
    const planned = weeklyPlan.find((p) => p.dishName.toLowerCase().includes(q));
    if (planned) {
      const card: TomatitoInteractiveCard = {
        type: 'recipe',
        title: planned.dishName,
        prepTime: planned.prepTime || '30 min',
        servings: planned.servings || household.peopleCount || 2,
        summary: `Planificado para ${planned.dayOfWeek} (${planned.slot})`,
        ingredients: planned.ingredients || [],
        missingIngredients: planned.missingIngredients || [],
        steps: planned.steps || [],
        imageCategory: planned.imageCategory || 'cuchara',
      };
      return {
        toolResultJson: JSON.stringify({ found: true, source: 'weeklyPlan', recipe: planned }),
        card,
      };
    }

    const past = meals.find((m) => m.dishName.toLowerCase().includes(q));
    if (past) {
      return {
        toolResultJson: JSON.stringify({ found: true, source: 'meals', recipe: past }),
      };
    }

    return {
      toolResultJson: JSON.stringify({
        found: false,
        note: 'No consta guardada en el menú ni en el historial; puedes redactar una receta casera sencilla adaptada a las preferencias y alimentos disponibles.',
      }),
    };
  }

  if (toolName === 'get_expiring_products') {
    const expiring = inventory
      .map((item) => ({ item, exp: getResolvedExpiry(item).status }))
      .filter(
        ({ exp }) =>
          exp.status === 'caducado' ||
          exp.status === 'caducidad_proxima' ||
          exp.status === 'consumo_preferente_pasado' ||
          exp.status === 'consumo_preferente_proximo'
      )
      .sort((a, b) => (a.exp.daysLeft ?? 99) - (b.exp.daysLeft ?? 99));

    const card: TomatitoInteractiveCard | undefined =
      expiring.length > 0
        ? {
            type: 'expiring',
            title:
              expiring.length === 1
                ? '1 alimento conviene aprovecharlo pronto'
                : `${expiring.length} alimentos convienen aprovecharse pronto`,
            items: expiring.slice(0, 6).map(({ item, exp }) => ({
              id: item.id,
              name: item.name,
              quantity: item.quantity,
              unit: item.unit,
              expiryLabel: exp.label,
              urgent: exp.status === 'caducado' || exp.status === 'caducidad_proxima',
            })),
            ctaLabel: 'Ver qué puedo cocinar',
            ctaSection: 'comidas',
          }
        : undefined;

    return {
      toolResultJson: JSON.stringify({
        count: expiring.length,
        safetyNote: 'Nunca afirmes que un alimento es seguro solo por su fecha; recuerda revisar aspecto y olor.',
        items: expiring.map(({ item, exp }) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          status: exp.status,
          label: exp.label,
          daysLeft: exp.daysLeft,
        })),
      }),
      card,
    };
  }

  if (toolName === 'suggest_food_usage') {
    const focus = str(input.focusIngredient, 80).toLowerCase();
    const usable = inventory
      .filter((i) => i.group === 'alimentacion' && i.quantity > 0 && getResolvedExpiry(i).status.status !== 'caducado')
      .map((i) => {
        const exp = getResolvedExpiry(i).status;
        return {
          name: i.name,
          quantity: i.quantity,
          unit: i.unit,
          expiryStatus: exp.status,
          expiryLabel: exp.label,
        };
      })
      .sort((a, b) => {
        const score = (s: string) =>
          s === 'caducidad_proxima' ? 0 : s === 'consumo_preferente_proximo' ? 1 : 2;
        return score(a.expiryStatus) - score(b.expiryStatus);
      });

    const expiringOnly = usable.filter(
      (u) => u.expiryStatus === 'caducidad_proxima' || u.expiryStatus === 'consumo_preferente_proximo'
    );

    const card: TomatitoInteractiveCard | undefined =
      expiringOnly.length > 0
        ? {
            type: 'expiring',
            title: 'Alimentos prioritarios para aprovechar',
            items: expiringOnly.slice(0, 5).map((u, idx) => ({
              id: `exp_${idx}`,
              name: u.name,
              quantity: u.quantity,
              unit: u.unit,
              expiryLabel: u.expiryLabel,
              urgent: u.expiryStatus === 'caducidad_proxima',
            })),
            ctaLabel: 'Ver qué puedo cocinar',
            ctaSection: 'comidas',
          }
        : undefined;

    return {
      toolResultJson: JSON.stringify({
        focusIngredient: focus || null,
        peopleCount: household.peopleCount || 2,
        allergies: household.allergies || 'Ninguna',
        dislikedFoods: household.dislikedFoods || 'Ninguno',
        favoriteDishes: memory?.favoriteDishes || [],
        expiringSoon: expiringOnly.slice(0, 10),
        otherAvailable: usable.slice(0, 25),
      }),
      card,
    };
  }

  if (toolName === 'get_home_summary') {
    const availableCount = inventory.filter((i) => getStockStatus(i) === 'disponible').length;
    const lowStockCount = inventory.filter((i) => getStockStatus(i) === 'poco').length;
    const outOfStockCount = inventory.filter((i) => getStockStatus(i) === 'agotado').length;
    const expiringCount = inventory.filter((i) => {
      const s = getResolvedExpiry(i).status.status;
      return (
        s === 'caducado' ||
        s === 'caducidad_proxima' ||
        s === 'consumo_preferente_pasado' ||
        s === 'consumo_preferente_proximo'
      );
    }).length;
    const pendingShoppingCount = shoppingList.filter((s) => !s.purchased).length;
    const plannedMealsCount = weeklyPlan.filter((p) => p.status !== 'cocinado').length;

    const card: TomatitoInteractiveCard = {
      type: 'summary',
      title: `Resumen de ${household.name || 'tu casa'}`,
      availableCount,
      lowStockCount,
      outOfStockCount,
      expiringCount,
      pendingShoppingCount,
      plannedMealsCount,
    };

    return {
      toolResultJson: JSON.stringify(card),
      card,
    };
  }

  // =========================================================================
  // LEVEL 2 & LEVEL 3: VALIDATED MUTATION PROPOSALS (NEVER AUTO-EXECUTED)
  // =========================================================================
  if (toolName === 'add_inventory_product') {
    const name = str(input.name, 100);
    if (!name) {
      return { toolResultJson: JSON.stringify({ error: 'Falta el nombre del producto.' }) };
    }
    const quantity = num(input.quantity, 0.1, 10000, 1);
    const unit = normalizeUnit(input.unit);
    const { category, group } = normalizeCategory(input.category);
    const location = normalizeLocation(input.location);
    const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(str(input.expiryDate, 10))
      ? str(input.expiryDate, 10)
      : '';
    const expiryType =
      expiryDate && (input.expiryType === 'caducidad' || input.expiryType === 'consumo_preferente')
        ? input.expiryType
        : expiryDate
          ? 'consumo_preferente'
          : 'ninguna';
    const notes = str(input.notes, 200);

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'add_inventory_product',
      level: 2,
      title: 'Añadir producto a tu casa',
      confirmationPrompt: `Voy a añadir ${quantity} ${unit} de ${name} en ${getLocationLabel(location).toLowerCase()}. ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        name,
        quantity,
        unit,
        category,
        group,
        location,
        minQuantity: 1,
        expiryDate,
        expiryType,
        notes,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'update_inventory_quantity') {
    const productName = str(input.productName, 100);
    const givenId = str(input.inventoryItemId, 128);
    const matched =
      (givenId && inventory.find((i) => i.id === givenId)) ||
      inventory.find((i) => i.name.toLowerCase() === productName.toLowerCase()) ||
      inventory.find((i) => i.name.toLowerCase().includes(productName.toLowerCase()));

    if (!matched) {
      return {
        toolResultJson: JSON.stringify({
          error: `No encuentro «${productName}» en el inventario actual. Pregunta si quiere añadirlo como producto nuevo.`,
        }),
      };
    }

    const newQuantity = num(input.newQuantity, 0, 100000, matched.quantity);
    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'update_inventory_quantity',
      level: 2,
      title: 'Actualizar cantidad',
      confirmationPrompt: `Voy a cambiar ${matched.name} de ${matched.quantity} a ${newQuantity} ${matched.unit}. ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        itemId: matched.id,
        itemName: matched.name,
        previousQuantity: matched.quantity,
        newQuantity,
        unit: matched.unit,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'remove_inventory_product') {
    const productName = str(input.productName, 100);
    const givenId = str(input.inventoryItemId, 128);
    const matched =
      (givenId && inventory.find((i) => i.id === givenId)) ||
      inventory.find((i) => i.name.toLowerCase() === productName.toLowerCase()) ||
      inventory.find((i) => i.name.toLowerCase().includes(productName.toLowerCase()));

    if (!matched) {
      return {
        toolResultJson: JSON.stringify({
          error: `No he encontrado «${productName}» en tu inventario.`,
        }),
      };
    }

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'remove_inventory_product',
      level: 3,
      title: 'Eliminar producto de tu casa',
      confirmationPrompt: `¿Seguro que quieres eliminar «${matched.name}» (${matched.quantity} ${matched.unit}) de tu casa? Esta acción no se puede deshacer.`,
      confirmButtonLabel: 'Sí, eliminar',
      payload: {
        itemId: matched.id,
        itemName: matched.name,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 3,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'add_shopping_item') {
    const rawItems = Array.isArray(input.items) ? input.items.slice(0, 15) : [];
    const cleaned = rawItems
      .map((entry: unknown) => {
        const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        const name = str(obj.name, 100);
        if (!name) return null;
        return {
          name,
          quantity: num(obj.quantity, 0.1, 10000, 1),
          unit: normalizeUnit(obj.unit),
          category: normalizeShoppingCategory(obj.category),
          notes: str(obj.notes, 180),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (cleaned.length === 0) {
      return { toolResultJson: JSON.stringify({ error: 'No se indicaron productos válidos para la compra.' }) };
    }

    const summaryList = cleaned.map((c) => `${c.quantity} ${c.unit} de ${c.name}`).join(', ');
    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'add_shopping_item',
      level: 2,
      title: 'Añadir a tu lista de la compra',
      confirmationPrompt: `Voy a añadir a tu compra: ${summaryList}. ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: { items: cleaned },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'update_shopping_item') {
    const itemName = str(input.itemName, 100);
    const givenId = str(input.shoppingItemId, 128);
    const matched =
      (givenId && shoppingList.find((s) => s.id === givenId)) ||
      shoppingList.find((s) => s.name.toLowerCase() === itemName.toLowerCase()) ||
      shoppingList.find((s) => s.name.toLowerCase().includes(itemName.toLowerCase()));

    if (!matched) {
      return {
        toolResultJson: JSON.stringify({
          error: `No encuentro «${itemName}» en la lista de la compra actual.`,
        }),
      };
    }

    const quantity = input.quantity !== undefined ? num(input.quantity, 0.1, 10000, matched.quantity) : matched.quantity;
    const purchased = input.purchased !== undefined ? Boolean(input.purchased) : matched.purchased;

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'update_shopping_item',
      level: 2,
      title: 'Actualizar producto de la compra',
      confirmationPrompt: `Voy a actualizar «${matched.name}» (${quantity} ${matched.unit}${purchased ? ', marcado como comprado' : ''}). ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        itemId: matched.id,
        itemName: matched.name,
        quantity,
        purchased,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'complete_purchase') {
    const purchasedItems = shoppingList.filter((s) => s.purchased);
    if (purchasedItems.length === 0) {
      return {
        toolResultJson: JSON.stringify({
          error: 'No hay productos marcados como comprados todavía en la lista.',
        }),
      };
    }

    const notes = str(input.notes, 200) || 'Compra cerrada con Tomatito';
    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'complete_purchase',
      level: 2,
      title: 'Finalizar y archivar compra',
      confirmationPrompt: `Voy a guardar ${purchasedItems.length} productos comprados en tu historial y limpiar los ya comprados de la lista. ¿Lo confirmo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        itemIds: purchasedItems.map((i) => i.id),
        notes,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'transfer_purchase_to_inventory') {
    const requestedNames = Array.isArray(input.itemNames)
      ? input.itemNames.map((n) => str(n, 80).toLowerCase()).filter(Boolean)
      : [];

    const matchedShopping =
      requestedNames.length > 0
        ? shoppingList.filter((s) =>
            requestedNames.some((rn) => s.name.toLowerCase().includes(rn) || rn.includes(s.name.toLowerCase()))
          )
        : shoppingList.filter((s) => s.purchased);

    if (matchedShopping.length === 0) {
      return {
        toolResultJson: JSON.stringify({
          error: 'No he encontrado esos productos en tu lista de la compra. Si los compraste fuera de la lista, usa add_inventory_product para añadirlos directamente.',
        }),
      };
    }

    const label = matchedShopping.map((m) => `${m.quantity} ${m.unit} de ${m.name}`).join(', ');
    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'transfer_purchase_to_inventory',
      level: 2,
      title: 'Pasar compra a tu casa',
      confirmationPrompt: `Voy a incorporar a tu inventario: ${label}. ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        shoppingItemIds: matchedShopping.map((m) => m.id),
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'generate_meal_plan') {
    const daysCount = num(input.daysCount, 1, 7, 3);
    const rawEntries = Array.isArray(input.entries) ? input.entries.slice(0, 21) : [];
    const entries = rawEntries
      .map((e: unknown) => {
        const obj = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        const dayOfWeek = str(obj.dayOfWeek, 20).toLowerCase();
        const slot = str(obj.slot, 20).toLowerCase();
        const dishName = str(obj.dishName, 120);
        if (!VALID_DAYS.has(dayOfWeek) || !VALID_SLOTS.has(slot) || !dishName) return null;
        return {
          dayOfWeek: dayOfWeek as DayOfWeek,
          slot: slot as MealSlot,
          dishName,
          prepTime: str(obj.prepTime, 40) || '30 min',
          ingredients: Array.isArray(obj.ingredients) ? obj.ingredients.slice(0, 20).map((s) => str(s, 140)).filter(Boolean) : [],
          missingIngredients: Array.isArray(obj.missingIngredients) ? obj.missingIngredients.slice(0, 20).map((s) => str(s, 140)).filter(Boolean) : [],
          steps: Array.isArray(obj.steps) ? obj.steps.slice(0, 10).map((s) => str(s, 180)).filter(Boolean) : [],
          imageCategory:
            obj.imageCategory === 'carne' ||
            obj.imageCategory === 'pescado' ||
            obj.imageCategory === 'huevos' ||
            obj.imageCategory === 'cuchara'
              ? obj.imageCategory
              : 'cuchara',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (entries.length === 0) {
      return { toolResultJson: JSON.stringify({ error: 'No se generaron platos válidos para el menú.' }) };
    }

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'generate_meal_plan',
      level: 2,
      title: `Guardar menú de ${daysCount} ${daysCount === 1 ? 'día' : 'días'}`,
      confirmationPrompt: `He preparado ${entries.length} comidas para tu menú (${daysCount} ${daysCount === 1 ? 'día' : 'días'}). ¿Lo guardo en tu plan semanal?`,
      confirmButtonLabel: 'Sí, guardar menú',
      payload: { daysCount, entries },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'replace_meal') {
    const dayOfWeek = str(input.dayOfWeek, 20).toLowerCase();
    const slot = str(input.slot, 20).toLowerCase();
    const newDishName = str(input.newDishName, 120);
    if (!VALID_DAYS.has(dayOfWeek) || !VALID_SLOTS.has(slot) || !newDishName) {
      return { toolResultJson: JSON.stringify({ error: 'Faltan día, momento o nombre del nuevo plato.' }) };
    }

    const existingSlot = weeklyPlan.find(
      (p) => p.dayOfWeek === dayOfWeek && p.slot === slot && p.status !== 'cocinado'
    );
    const dayLabel = DAYS_OF_WEEK.find((d) => d.id === dayOfWeek)?.label || dayOfWeek;

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'replace_meal',
      level: 2,
      title: `Cambiar ${slot} del ${dayLabel.toLowerCase()}`,
      confirmationPrompt: existingSlot
        ? `Voy a cambiar «${existingSlot.dishName}» por «${newDishName}» el ${dayLabel.toLowerCase()} (${slot}) sin tocar el resto del menú. ¿Lo guardo?`
        : `Voy a poner «${newDishName}» para el ${dayLabel.toLowerCase()} (${slot}). ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar cambio',
      payload: {
        existingPlanId: existingSlot?.id || '',
        dayOfWeek,
        slot,
        dishName: newDishName,
        prepTime: str(input.prepTime, 40) || '30 min',
        ingredients: Array.isArray(input.ingredients) ? input.ingredients.slice(0, 20).map((s) => str(s, 140)).filter(Boolean) : [],
        missingIngredients: Array.isArray(input.missingIngredients) ? input.missingIngredients.slice(0, 20).map((s) => str(s, 140)).filter(Boolean) : [],
        steps: Array.isArray(input.steps) ? input.steps.slice(0, 10).map((s) => str(s, 180)).filter(Boolean) : [],
        imageCategory:
          input.imageCategory === 'carne' ||
          input.imageCategory === 'pescado' ||
          input.imageCategory === 'huevos' ||
          input.imageCategory === 'cuchara'
            ? input.imageCategory
            : 'cuchara',
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'mark_meal_as_cooked') {
    const dishName = str(input.dishName, 120);
    const mealType = VALID_SLOTS.has(str(input.mealType, 20)) ? (str(input.mealType, 20) as MealSlot) : 'comida';
    const servings = num(input.servings, 1, 20, household.peopleCount || 2);
    if (!dishName) {
      return { toolResultJson: JSON.stringify({ error: 'Indica qué plato se ha cocinado.' }) };
    }

    const rawUsed = Array.isArray(input.ingredientsUsed) ? input.ingredientsUsed.slice(0, 12) : [];
    const deductions: Array<{ itemId: string; itemName: string; currentQty: number; deductQty: number; newQuantity: number; unit: string }> = [];
    for (const u of rawUsed) {
      const obj = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
      const pName = str(obj.productName, 80).toLowerCase();
      const inv = inventory.find((i) => i.name.toLowerCase().includes(pName) || pName.includes(i.name.toLowerCase()));
      if (!inv) continue;
      const deductQty = num(obj.deductQuantity, 0, inv.quantity, 0);
      if (deductQty <= 0) continue;
      deductions.push({
        itemId: inv.id,
        itemName: inv.name,
        currentQty: inv.quantity,
        deductQty,
        newQuantity: Math.max(0, Math.round((inv.quantity - deductQty) * 100) / 100),
        unit: inv.unit,
      });
    }

    const deductSummary =
      deductions.length > 0
        ? ` y descontar ${deductions.map((d) => `${d.deductQty} ${d.unit} de ${d.itemName}`).join(', ')}`
        : '';

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'mark_meal_as_cooked',
      level: 2,
      title: 'Registrar comida preparada',
      confirmationPrompt: `Voy a anotar «${dishName}» en tus comidas preparadas${deductSummary}. ¿Lo guardo?`,
      confirmButtonLabel: 'Sí, guardar',
      payload: {
        dishName,
        mealType,
        servings,
        deductions,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 2,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  if (toolName === 'update_household_memory') {
    const addFavoriteDish = str(input.addFavoriteDish, 100);
    const addDislikedDish = str(input.addDislikedDish, 100);
    const addStapleIngredient = str(input.addStapleIngredient, 80);
    const cookingStyle = str(input.cookingStyle, 250);
    const menuPreferences = str(input.menuPreferences, 250);
    const availableCookingMinutes =
      input.availableCookingMinutes !== undefined
        ? num(input.availableCookingMinutes, 5, 180, 35)
        : undefined;
    const budgetLevel =
      input.budgetLevel === 'economico' ||
      input.budgetLevel === 'equilibrado' ||
      input.budgetLevel === 'flexible'
        ? input.budgetLevel
        : undefined;

    const changes: string[] = [];
    if (addFavoriteDish) changes.push(`plato favorito «${addFavoriteDish}»`);
    if (addDislikedDish) changes.push(`evitar «${addDislikedDish}»`);
    if (addStapleIngredient) changes.push(`ingrediente habitual «${addStapleIngredient}»`);
    if (cookingStyle) changes.push(`estilo de cocina «${cookingStyle}»`);
    if (availableCookingMinutes !== undefined) changes.push(`${availableCookingMinutes} min para cocinar`);
    if (budgetLevel) changes.push(`presupuesto ${budgetLevel}`);
    if (menuPreferences) changes.push(`preferencias de menú`);

    if (changes.length === 0) {
      return { toolResultJson: JSON.stringify({ error: 'No se indicaron cambios para guardar en memoria.' }) };
    }

    const action = registerPendingOperation(userEmail, activeHouseholdId, {
      operationId: makeOperationId(),
      toolName: 'update_household_memory' as TomatitoMutationToolName,
      level: 3,
      title: 'Guardar en la memoria de la casa',
      confirmationPrompt: `¿Quieres que recuerde para el hogar: ${changes.join(', ')}?`,
      confirmButtonLabel: 'Sí, recordar',
      payload: {
        addFavoriteDish,
        addDislikedDish,
        addStapleIngredient,
        cookingStyle,
        availableCookingMinutes,
        budgetLevel,
        menuPreferences,
      },
    });

    return {
      toolResultJson: JSON.stringify({
        requiresConfirmation: true,
        level: 3,
        operationId: action.operationId,
        prompt: action.confirmationPrompt,
      }),
      pendingAction: action,
    };
  }

  return {
    toolResultJson: JSON.stringify({ error: `Herramienta desconocida: ${toolName}` }),
  };
}
