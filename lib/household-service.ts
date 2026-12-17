'use client';

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  UserProfile,
  Household,
  HouseholdMemory,
  DEFAULT_HOUSEHOLD_MEMORY,
  TomatitoStoredMessage,
  InventoryItem,
  MealRecord,
  WeeklyMealPlan,
  ShoppingItem,
  PurchaseHistory,
  ReceiptPhotoDoc,
  ReceiptTaxLine,
  ProductGroup,
  UnitType,
  UNITS,
  StorageLocation,
  LOCATIONS,
  ExpiryType,
  ShoppingCategory,
  SHOPPING_CATEGORIES,
  DayOfWeek,
  MealSlot,
  ImageCategory,
  mapProductCategoryToShoppingCategory,
  mapShoppingCategoryToInventoryDefaults,
  getTodayISO,
} from './types';
import { estimateShelfLife, resolveItemExpiry } from './shelf-life';

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function clampNum(val: number, min: number, max: number): number {
  const n = Number(val);
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export const SHARED_HOUSEHOLD_ID = 'casa_principal';
export const MADRID_HOUSEHOLD_ID = 'home_madrid';
export const TOMATITO_CONVERSATION_DOC_ID = 'default';

const IVAN_EMAIL = 'ivanlopezh92@gmail.com';

export const HOUSEHOLD_DEFAULTS = {
  [SHARED_HOUSEHOLD_ID]: {
    name: 'Mi Casa · Mutxamel',
    slug: 'home_alicante',
    city: 'Mutxamel',
    address: 'Mutxamel, Alicante, España',
    defaultLocation: 'Mutxamel, Alicante, España',
    country: 'España',
    timezone: 'Europe/Madrid',
  },
  [MADRID_HOUSEHOLD_ID]: {
    name: 'Mi Casa · Madrid',
    slug: 'home_madrid',
    city: 'Madrid',
    address: 'Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España',
    defaultLocation: 'Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España',
    country: 'España',
    timezone: 'Europe/Madrid',
  },
} as const;

export interface EnsureHouseholdsResult {
  activeHousehold: Household;
  households: Household[];
  userProfile: UserProfile;
}

async function ensureSingleHouseholdDoc(params: {
  householdId: typeof SHARED_HOUSEHOLD_ID | typeof MADRID_HOUSEHOLD_ID;
  uid: string;
  cleanName: string;
  onboardingCompletedDefault: boolean;
  peopleCountDefault: number;
}): Promise<Household> {
  const { householdId, uid, cleanName, onboardingCompletedDefault, peopleCountDefault } = params;
  const defaults = HOUSEHOLD_DEFAULTS[householdId];
  const hhPath = `households/${householdId}`;

  let existingHousehold: Household | null = null;
  try {
    const hhSnap = await getDoc(doc(db, 'households', householdId));
    if (hhSnap.exists()) {
      existingHousehold = hhSnap.data() as Household;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, hhPath);
  }

  if (existingHousehold) {
    // Ensure member doc exists for this authorized user
    let hasMemberDoc = false;
    try {
      const memberSnap = await getDoc(doc(db, 'households', householdId, 'members', uid));
      hasMemberDoc = memberSnap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `households/${householdId}/members/${uid}`);
    }

    if (!hasMemberDoc) {
      try {
        await setDoc(doc(db, 'households', householdId, 'members', uid), {
          uid,
          householdId,
          role: existingHousehold.ownerId === uid ? 'owner' : 'member',
          displayName: cleanName,
          joinedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `households/${householdId}/members/${uid}`);
      }
    }

    // Non-destructive enrichment of missing location metadata (NEVER touches subcollections)
    const metadataPatch: Record<string, unknown> = {};
    if (!existingHousehold.slug) metadataPatch.slug = defaults.slug;
    if (!existingHousehold.city) metadataPatch.city = defaults.city;
    if (!existingHousehold.country) metadataPatch.country = defaults.country;
    if (!existingHousehold.timezone) metadataPatch.timezone = defaults.timezone;
    if (!existingHousehold.address && defaults.address) {
      metadataPatch.address = existingHousehold.defaultLocation || defaults.address;
    }
    if (!existingHousehold.defaultLocation) {
      metadataPatch.defaultLocation = defaults.defaultLocation;
    }
    if (
      householdId === SHARED_HOUSEHOLD_ID &&
      existingHousehold.name.trim().toLowerCase() === 'mi casa'
    ) {
      metadataPatch.name = defaults.name;
    }

    if (Object.keys(metadataPatch).length > 0) {
      try {
        await updateDoc(doc(db, 'households', householdId), {
          ...metadataPatch,
          updatedAt: serverTimestamp(),
        });
        existingHousehold = {
          ...existingHousehold,
          ...(metadataPatch as Partial<Household>),
        };
      } catch {
        // Non-fatal: continue with existingHousehold if offline or transient error
      }
    }

    return existingHousehold;
  }

  // Create household + owner member atomically in a single writeBatch
  const firstName = cleanName.split(' ')[0] || '';
  const newHousehold: Household = {
    id: householdId,
    ownerId: uid,
    name: defaults.name,
    slug: defaults.slug,
    city: defaults.city,
    address: defaults.address,
    country: defaults.country,
    timezone: defaults.timezone,
    memberName: firstName,
    peopleCount: peopleCountDefault,
    dietaryPreferences: '',
    allergies: '',
    dislikedFoods: '',
    defaultLocation: defaults.defaultLocation,
    repeatIntervalDays: 14,
    onboardingCompleted: onboardingCompletedDefault,
  };

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(doc(db, 'households', householdId), {
      ...newHousehold,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'households', householdId, 'members', uid), {
      uid,
      householdId,
      role: 'owner',
      displayName: cleanName,
      joinedAt: now,
    });

    await batch.commit();
    return newHousehold;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, hhPath);
  }
}

export async function ensureUserAndHousehold(
  uid: string,
  displayName: string,
  email?: string | null,
  authorizedHouseholdIds?: string[]
): Promise<EnsureHouseholdsResult> {
  const userPath = `users/${uid}`;
  const cleanName = clampStr(displayName || 'Mi familia', 80);
  const normalizedEmail = (email || '').trim().toLowerCase();
  const canAccessMadrid =
    (Array.isArray(authorizedHouseholdIds) &&
      authorizedHouseholdIds.includes(MADRID_HOUSEHOLD_ID)) ||
    normalizedEmail === IVAN_EMAIL;

  // 1. Always ensure primary household (Mi Casa · Mutxamel -> casa_principal)
  const mutxamelHousehold = await ensureSingleHouseholdDoc({
    householdId: SHARED_HOUSEHOLD_ID,
    uid,
    cleanName,
    onboardingCompletedDefault: false,
    peopleCountDefault: 2,
  });

  const households: Household[] = [mutxamelHousehold];

  // 2. For Iván only, idempotently ensure independent empty household (Mi Casa · Madrid -> home_madrid)
  if (canAccessMadrid) {
    const madridHousehold = await ensureSingleHouseholdDoc({
      householdId: MADRID_HOUSEHOLD_ID,
      uid,
      cleanName,
      onboardingCompletedDefault: true,
      peopleCountDefault: 1,
    });
    households.push(madridHousehold);
  }

  // 3. Read or bootstrap /users/{uid} and restore persisted activeHouseId
  let existingUserProfile: UserProfile | null = null;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      existingUserProfile = userSnap.data() as UserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const allowedIds = new Set(households.map((h) => h.id));
  const storedCandidate =
    existingUserProfile?.activeHouseId || existingUserProfile?.householdId || SHARED_HOUSEHOLD_ID;
  const resolvedActiveId = allowedIds.has(storedCandidate)
    ? storedCandidate
    : SHARED_HOUSEHOLD_ID;

  if (!existingUserProfile) {
    const newProfile: UserProfile = {
      uid,
      householdId: resolvedActiveId,
      activeHouseId: resolvedActiveId,
      displayName: cleanName,
      personalNotes: '',
    };
    try {
      const now = serverTimestamp();
      await setDoc(doc(db, 'users', uid), {
        ...newProfile,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
    existingUserProfile = newProfile;
  } else if (
    existingUserProfile.activeHouseId !== resolvedActiveId ||
    existingUserProfile.householdId !== resolvedActiveId
  ) {
    try {
      await updateDoc(doc(db, 'users', uid), {
        householdId: resolvedActiveId,
        activeHouseId: resolvedActiveId,
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      });
      existingUserProfile = {
        ...existingUserProfile,
        householdId: resolvedActiveId,
        activeHouseId: resolvedActiveId,
        displayName: cleanName,
      };
    } catch {
      // Continue safely with resolvedActiveId in memory
    }
  }

  const activeHousehold =
    households.find((h) => h.id === resolvedActiveId) || mutxamelHousehold;

  return {
    activeHousehold,
    households,
    userProfile: existingUserProfile,
  };
}

export async function setUserActiveHousehold(
  uid: string,
  targetHouseholdId: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      householdId: targetHouseholdId,
      activeHouseId: targetHouseholdId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserPersonalNotes(
  uid: string,
  personalNotes: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      personalNotes: clampStr(personalNotes, 600),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveHouseholdConversation(
  household: Household,
  uid: string,
  messages: TomatitoStoredMessage[]
): Promise<void> {
  const path = `households/${household.id}/conversations/${TOMATITO_CONVERSATION_DOC_ID}`;
  const ref = doc(db, 'households', household.id, 'conversations', TOMATITO_CONVERSATION_DOC_ID);
  const sanitized = messages
    .slice(-40)
    .map((m) => ({
      id: clampStr(m.id, 64) || generateSafeId('msg'),
      role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
      text: clampStr(m.text, 2500),
      createdAtIso: clampStr(m.createdAtIso, 40) || new Date().toISOString(),
    }))
    .filter((m) => m.text.length > 0);

  try {
    const existing = await getDoc(ref);
    const now = serverTimestamp();
    if (existing.exists()) {
      await updateDoc(ref, {
        messages: sanitized,
        updatedAt: now,
      });
    } else {
      const memberIds = Array.from(new Set([household.ownerId, uid]));
      await setDoc(ref, {
        id: TOMATITO_CONVERSATION_DOC_ID,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        messages: sanitized,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearHouseholdConversation(householdId: string): Promise<void> {
  const path = `households/${householdId}/conversations/${TOMATITO_CONVERSATION_DOC_ID}`;
  const ref = doc(db, 'households', householdId, 'conversations', TOMATITO_CONVERSATION_DOC_ID);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateHouseholdSettings(
  householdId: string,
  updates: Partial<
    Pick<
      Household,
      | 'name'
      | 'city'
      | 'address'
      | 'country'
      | 'timezone'
      | 'memberName'
      | 'peopleCount'
      | 'dietaryPreferences'
      | 'allergies'
      | 'dislikedFoods'
      | 'defaultLocation'
      | 'repeatIntervalDays'
      | 'onboardingCompleted'
    >
  >
): Promise<void> {
  const path = `households/${householdId}`;
  const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) sanitized.name = clampStr(updates.name, 100) || 'Mi casa';
  if (updates.city !== undefined) sanitized.city = clampStr(updates.city, 80);
  if (updates.address !== undefined) sanitized.address = clampStr(updates.address, 220);
  if (updates.country !== undefined) sanitized.country = clampStr(updates.country, 60);
  if (updates.timezone !== undefined) sanitized.timezone = clampStr(updates.timezone, 60);
  if (updates.memberName !== undefined) sanitized.memberName = clampStr(updates.memberName, 80);
  if (updates.peopleCount !== undefined) sanitized.peopleCount = clampNum(updates.peopleCount, 1, 20);
  if (updates.dietaryPreferences !== undefined) sanitized.dietaryPreferences = clampStr(updates.dietaryPreferences, 500);
  if (updates.allergies !== undefined) sanitized.allergies = clampStr(updates.allergies, 500);
  if (updates.dislikedFoods !== undefined) sanitized.dislikedFoods = clampStr(updates.dislikedFoods, 500);
  if (updates.defaultLocation !== undefined) sanitized.defaultLocation = clampStr(updates.defaultLocation, 160);
  if (updates.repeatIntervalDays !== undefined) sanitized.repeatIntervalDays = clampNum(updates.repeatIntervalDays, 3, 60);
  if (updates.onboardingCompleted !== undefined) sanitized.onboardingCompleted = Boolean(updates.onboardingCompleted);

  try {
    await updateDoc(doc(db, 'households', householdId), sanitized);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// INVENTORY OPERATIONS
// ---------------------------------------------------------------------------
export interface InventoryInput {
  name: string;
  category: string;
  group: ProductGroup;
  quantity: number;
  unit: UnitType;
  location: StorageLocation;
  minQuantity: number;
  purchaseDate?: string;
  expiryDate: string;
  expiryType: ExpiryType;
  expiryEstimated?: boolean;
  notes: string;
}

function resolvePurchaseAndExpiry(input: {
  name: string;
  category: string;
  location: StorageLocation;
  purchaseDate?: string;
  expiryDate?: string;
  expiryType?: ExpiryType;
  expiryEstimated?: boolean;
}): {
  purchaseDate: string;
  expiryDate: string;
  expiryType: ExpiryType;
  expiryEstimated: boolean;
} {
  const purchaseDate =
    input.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate)
      ? input.purchaseDate
      : getTodayISO();

  // Respect an explicit user-selected date
  if (input.expiryType && input.expiryType !== 'ninguna' && input.expiryDate) {
    return {
      purchaseDate,
      expiryDate: clampStr(input.expiryDate, 10),
      expiryType: input.expiryType,
      expiryEstimated: Boolean(input.expiryEstimated),
    };
  }

  // Respect explicit "Sin fecha" override when caller explicitly turned off auto-estimation
  if (input.expiryEstimated === false && input.expiryType === 'ninguna') {
    return {
      purchaseDate,
      expiryDate: '',
      expiryType: 'ninguna',
      expiryEstimated: false,
    };
  }

  // Otherwise calculate automatically from purchaseDate + shelf-life reference table
  const est = estimateShelfLife(input.name, input.category, input.location, purchaseDate);
  return {
    purchaseDate,
    expiryDate: est.expiryDate,
    expiryType: est.expiryType,
    expiryEstimated: est.days !== null,
  };
}

export async function addInventoryItem(
  household: Household,
  uid: string,
  input: InventoryInput
): Promise<string> {
  const id = generateSafeId('prod');
  const path = `households/${household.id}/inventory/${id}`;
  const now = serverTimestamp();
  const resolved = resolvePurchaseAndExpiry(input);

  const payload = {
    id,
    householdId: household.id,
    ownerId: household.ownerId,
    memberIds: Array.from(new Set([household.ownerId, uid])).slice(0, 10),
    name: clampStr(input.name, 100) || 'Producto',
    category: clampStr(input.category, 40) || 'Otros alimentos',
    group: input.group,
    quantity: clampNum(input.quantity, 0, 100000),
    unit: input.unit,
    location: input.location,
    minQuantity: clampNum(input.minQuantity, 0, 100000),
    purchaseDate: resolved.purchaseDate,
    expiryDate: resolved.expiryDate,
    expiryType: resolved.expiryType,
    expiryEstimated: resolved.expiryEstimated,
    notes: clampStr(input.notes, 300),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'households', household.id, 'inventory', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function addMultipleInventoryItems(
  household: Household,
  uid: string,
  inputs: InventoryInput[]
): Promise<void> {
  const path = `households/${household.id}/inventory`;
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  try {
    const batch = writeBatch(db);
    for (const input of inputs) {
      const id = generateSafeId('prod');
      const resolved = resolvePurchaseAndExpiry(input);
      batch.set(doc(db, 'households', household.id, 'inventory', id), {
        id,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        name: clampStr(input.name, 100) || 'Producto',
        category: clampStr(input.category, 40) || 'Otros alimentos',
        group: input.group,
        quantity: clampNum(input.quantity, 0, 100000),
        unit: input.unit,
        location: input.location,
        minQuantity: clampNum(input.minQuantity, 0, 100000),
        purchaseDate: resolved.purchaseDate,
        expiryDate: resolved.expiryDate,
        expiryType: resolved.expiryType,
        expiryEstimated: resolved.expiryEstimated,
        notes: clampStr(input.notes, 300),
        createdAt: now,
        updatedAt: now,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateInventoryQuantity(
  householdId: string,
  itemId: string,
  newQuantity: number
): Promise<void> {
  const path = `households/${householdId}/inventory/${itemId}`;
  try {
    await updateDoc(doc(db, 'households', householdId, 'inventory', itemId), {
      quantity: clampNum(newQuantity, 0, 100000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInventoryItem(
  householdId: string,
  itemId: string,
  input: InventoryInput
): Promise<void> {
  const path = `households/${householdId}/inventory/${itemId}`;
  const purchaseDate =
    input.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate)
      ? input.purchaseDate
      : '';
  try {
    await updateDoc(doc(db, 'households', householdId, 'inventory', itemId), {
      name: clampStr(input.name, 100) || 'Producto',
      category: clampStr(input.category, 40) || 'Otros alimentos',
      group: input.group,
      quantity: clampNum(input.quantity, 0, 100000),
      unit: input.unit,
      location: input.location,
      minQuantity: clampNum(input.minQuantity, 0, 100000),
      purchaseDate,
      expiryDate: input.expiryType === 'ninguna' ? '' : clampStr(input.expiryDate, 10),
      expiryType: input.expiryType,
      expiryEstimated: input.expiryType === 'ninguna' ? false : Boolean(input.expiryEstimated),
      notes: clampStr(input.notes, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInventoryItem(
  householdId: string,
  itemId: string
): Promise<void> {
  const path = `households/${householdId}/inventory/${itemId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'inventory', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// SHOPPING LIST OPERATIONS
// ---------------------------------------------------------------------------
export interface ShoppingInput {
  name: string;
  category: ShoppingCategory;
  quantity: number;
  unit: UnitType;
  source: 'inventario' | 'receta' | 'manual';
  inventoryItemId?: string;
  notes?: string;
}

export async function upsertShoppingItems(
  household: Household,
  uid: string,
  existingList: ShoppingItem[],
  itemsToAdd: ShoppingInput[]
): Promise<{ added: number; updated: number }> {
  const path = `households/${household.id}/shoppingList`;
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);
  const now = serverTimestamp();

  // Deduplicate incoming items by normalized name
  const merged = new Map<string, ShoppingInput>();
  for (const item of itemsToAdd) {
    const key = item.name.trim().toLowerCase();
    if (!key) continue;
    const prev = merged.get(key);
    if (prev && prev.unit === item.unit) {
      merged.set(key, {
        ...prev,
        quantity: clampNum(prev.quantity + item.quantity, 0.1, 100000),
      });
    } else if (!prev) {
      merged.set(key, item);
    }
  }

  let added = 0;
  let updated = 0;

  try {
    const batch = writeBatch(db);
    for (const [key, item] of merged.entries()) {
      const existingMatch = existingList.find(
        (ex) => !ex.purchased && ex.name.trim().toLowerCase() === key
      );
      if (existingMatch) {
        const nextQty =
          existingMatch.unit === item.unit
            ? clampNum(existingMatch.quantity + item.quantity, 0.1, 100000)
            : existingMatch.quantity;
        batch.update(doc(db, 'households', household.id, 'shoppingList', existingMatch.id), {
          quantity: nextQty,
          updatedAt: now,
        });
        updated++;
      } else {
        const id = generateSafeId('shop');
        batch.set(doc(db, 'households', household.id, 'shoppingList', id), {
          id,
          householdId: household.id,
          ownerId: household.ownerId,
          memberIds,
          name: clampStr(item.name, 100),
          category: item.category,
          quantity: clampNum(item.quantity, 0.1, 100000),
          unit: item.unit,
          source: item.source,
          inventoryItemId: clampStr(item.inventoryItemId ?? '', 128),
          purchased: false,
          notes: clampStr(item.notes ?? '', 200),
          createdAt: now,
          updatedAt: now,
        });
        added++;
      }
    }
    if (added > 0 || updated > 0) {
      await batch.commit();
    }
    return { added, updated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncLowStockToShoppingList(
  household: Household,
  uid: string,
  inventory: InventoryItem[],
  shoppingList: ShoppingItem[]
): Promise<{ added: number; updated: number }> {
  const lowOrEmpty = inventory.filter(
    (item) => item.quantity <= 0 || item.quantity <= item.minQuantity
  );
  const toAdd: ShoppingInput[] = [];
  for (const item of lowOrEmpty) {
    const alreadyPending = shoppingList.some(
      (s) =>
        !s.purchased &&
        (s.inventoryItemId === item.id ||
          s.name.trim().toLowerCase() === item.name.trim().toLowerCase())
    );
    if (alreadyPending) continue;
    const needed = Math.max(1, item.minQuantity > 0 ? item.minQuantity * 2 - item.quantity : 1);
    toAdd.push({
      name: item.name,
      category: mapProductCategoryToShoppingCategory(item.category),
      quantity: clampNum(needed, 1, 10000),
      unit: item.unit,
      source: 'inventario',
      inventoryItemId: item.id,
      notes: item.quantity <= 0 ? 'Producto agotado' : 'Queda poco en casa',
    });
  }
  if (toAdd.length === 0) return { added: 0, updated: 0 };
  return upsertShoppingItems(household, uid, shoppingList, toAdd);
}

export async function updateShoppingItem(
  householdId: string,
  itemId: string,
  updates: Partial<Pick<ShoppingItem, 'name' | 'category' | 'quantity' | 'unit' | 'notes' | 'purchased'>>
): Promise<void> {
  const path = `households/${householdId}/shoppingList/${itemId}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) payload.name = clampStr(updates.name, 100);
  if (updates.category !== undefined) payload.category = updates.category;
  if (updates.quantity !== undefined) payload.quantity = clampNum(updates.quantity, 0.1, 100000);
  if (updates.unit !== undefined) payload.unit = updates.unit;
  if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, 200);
  if (updates.purchased !== undefined) payload.purchased = Boolean(updates.purchased);

  try {
    await updateDoc(doc(db, 'households', householdId, 'shoppingList', itemId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteShoppingItem(
  householdId: string,
  itemId: string
): Promise<void> {
  const path = `households/${householdId}/shoppingList/${itemId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'shoppingList', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function confirmPurchasedItemAndSyncInventory(
  household: Household,
  uid: string,
  shoppingItem: ShoppingItem,
  confirmedQuantity: number,
  inventory: InventoryItem[]
): Promise<void> {
  const path = `households/${household.id}/shoppingList/${shoppingItem.id}`;
  const now = serverTimestamp();
  const qty = clampNum(confirmedQuantity, 0.1, 100000);
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  const matchedInventory =
    inventory.find((i) => i.id === shoppingItem.inventoryItemId) ||
    inventory.find(
      (i) => i.name.trim().toLowerCase() === shoppingItem.name.trim().toLowerCase()
    );

  try {
    const batch = writeBatch(db);

    batch.update(doc(db, 'households', household.id, 'shoppingList', shoppingItem.id), {
      purchased: true,
      quantity: qty,
      updatedAt: now,
    });

    if (matchedInventory) {
      const today = getTodayISO();
      const shouldRefreshExpiry =
        matchedInventory.quantity <= 0 ||
        !matchedInventory.expiryDate ||
        matchedInventory.expiryType === 'ninguna';
      if (shouldRefreshExpiry) {
        const est = estimateShelfLife(
          matchedInventory.name,
          matchedInventory.category,
          matchedInventory.location,
          today
        );
        batch.update(doc(db, 'households', household.id, 'inventory', matchedInventory.id), {
          quantity: clampNum(matchedInventory.quantity + qty, 0, 100000),
          purchaseDate: today,
          expiryDate: est.expiryDate,
          expiryType: est.expiryType,
          expiryEstimated: est.days !== null,
          updatedAt: now,
        });
      } else {
        batch.update(doc(db, 'households', household.id, 'inventory', matchedInventory.id), {
          quantity: clampNum(matchedInventory.quantity + qty, 0, 100000),
          updatedAt: now,
        });
      }
    } else {
      const defaults = mapShoppingCategoryToInventoryDefaults(shoppingItem.category);
      const newProdId = generateSafeId('prod');
      const today = getTodayISO();
      const est = estimateShelfLife(shoppingItem.name, defaults.category, defaults.location, today);
      batch.set(doc(db, 'households', household.id, 'inventory', newProdId), {
        id: newProdId,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        name: clampStr(shoppingItem.name, 100),
        category: defaults.category,
        group: defaults.group,
        quantity: qty,
        unit: shoppingItem.unit,
        location: defaults.location,
        minQuantity: 1,
        purchaseDate: today,
        expiryDate: est.expiryDate,
        expiryType: est.expiryType,
        expiryEstimated: est.days !== null,
        notes: 'Añadido desde la compra',
        createdAt: now,
        updatedAt: now,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function finishShoppingTripAndArchive(
  household: Household,
  uid: string,
  purchasedItems: ShoppingItem[],
  notes: string
): Promise<void> {
  if (purchasedItems.length === 0) return;
  const purchaseId = generateSafeId('compra');
  const path = `households/${household.id}/purchaseHistory/${purchaseId}`;
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'households', household.id, 'purchaseHistory', purchaseId), {
      id: purchaseId,
      householdId: household.id,
      ownerId: household.ownerId,
      memberIds,
      recordType: 'lista',
      purchaseDate: getTodayISO(),
      itemCount: Math.min(200, purchasedItems.length),
      itemsSummary: purchasedItems
        .slice(0, 100)
        .map((i) => clampStr(`${i.name} (${i.quantity} ${i.unit})`, 180)),
      notes: clampStr(notes, 300),
      createdAt: now,
      updatedAt: now,
    });

    for (const item of purchasedItems) {
      batch.delete(doc(db, 'households', household.id, 'shoppingList', item.id));
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// MEAL HISTORY & INVENTORY DEDUCTION
// ---------------------------------------------------------------------------
export async function recordCookedMealAndDeduct(
  household: Household,
  uid: string,
  meal: {
    dishName: string;
    mealDate: string;
    mealType: MealSlot;
    mainIngredients: string[];
    servings: number;
    recipeSummary: string;
    imageCategory: ImageCategory;
  },
  deductions: Array<{ itemId: string; newQuantity: number }>,
  weeklyPlanId?: string
): Promise<string> {
  const mealId = generateSafeId('meal');
  const path = `households/${household.id}/meals/${mealId}`;
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'households', household.id, 'meals', mealId), {
      id: mealId,
      householdId: household.id,
      ownerId: household.ownerId,
      memberIds,
      dishName: clampStr(meal.dishName, 120) || 'Comida casera',
      mealDate: clampStr(meal.mealDate, 10) || getTodayISO(),
      mealType: meal.mealType,
      mainIngredients: meal.mainIngredients
        .slice(0, 15)
        .map((s) => clampStr(s, 100))
        .filter(Boolean),
      servings: clampNum(meal.servings, 1, 20),
      recipeSummary: clampStr(meal.recipeSummary, 2000),
      imageCategory: meal.imageCategory,
      createdAt: now,
      updatedAt: now,
    });

    for (const d of deductions) {
      batch.update(doc(db, 'households', household.id, 'inventory', d.itemId), {
        quantity: clampNum(d.newQuantity, 0, 100000),
        updatedAt: now,
      });
    }

    if (weeklyPlanId) {
      batch.update(doc(db, 'households', household.id, 'weeklyPlan', weeklyPlanId), {
        status: 'cocinado',
        updatedAt: now,
      });
    }

    await batch.commit();
    return mealId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteMealRecord(
  householdId: string,
  mealId: string
): Promise<void> {
  const path = `households/${householdId}/meals/${mealId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'meals', mealId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// WEEKLY MEAL PLAN OPERATIONS
// ---------------------------------------------------------------------------
export interface WeeklyPlanInput {
  weekStart: string;
  dayOfWeek: DayOfWeek;
  slot: MealSlot;
  dishName: string;
  prepTime: string;
  servings: number;
  ingredients: string[];
  missingIngredients: string[];
  steps: string[];
  imageCategory: ImageCategory;
  status: 'pendiente' | 'aceptado';
}

export async function saveWeeklyPlanEntries(
  household: Household,
  uid: string,
  entries: WeeklyPlanInput[]
): Promise<void> {
  const path = `households/${household.id}/weeklyPlan`;
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  try {
    const batch = writeBatch(db);
    for (const entry of entries) {
      const planId = generateSafeId('plan');
      batch.set(doc(db, 'households', household.id, 'weeklyPlan', planId), {
        id: planId,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        weekStart: clampStr(entry.weekStart, 10),
        dayOfWeek: entry.dayOfWeek,
        slot: entry.slot,
        dishName: clampStr(entry.dishName, 120) || 'Plato planificado',
        prepTime: clampStr(entry.prepTime, 40),
        servings: clampNum(entry.servings, 1, 20),
        ingredients: entry.ingredients.slice(0, 30).map((s) => clampStr(s, 180)).filter(Boolean),
        missingIngredients: entry.missingIngredients.slice(0, 30).map((s) => clampStr(s, 180)).filter(Boolean),
        steps: entry.steps.slice(0, 20).map((s) => clampStr(s, 195)).filter(Boolean),
        imageCategory: entry.imageCategory,
        status: entry.status,
        createdAt: now,
        updatedAt: now,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateWeeklyPlanEntry(
  householdId: string,
  planId: string,
  updates: Partial<
    Pick<
      WeeklyMealPlan,
      'dishName' | 'prepTime' | 'servings' | 'ingredients' | 'missingIngredients' | 'steps' | 'imageCategory' | 'status'
    >
  >
): Promise<void> {
  const path = `households/${householdId}/weeklyPlan/${planId}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.dishName !== undefined) payload.dishName = clampStr(updates.dishName, 120);
  if (updates.prepTime !== undefined) payload.prepTime = clampStr(updates.prepTime, 40);
  if (updates.servings !== undefined) payload.servings = clampNum(updates.servings, 1, 20);
  if (updates.ingredients !== undefined) {
    payload.ingredients = updates.ingredients.slice(0, 30).map((s) => clampStr(s, 180)).filter(Boolean);
  }
  if (updates.missingIngredients !== undefined) {
    payload.missingIngredients = updates.missingIngredients.slice(0, 30).map((s) => clampStr(s, 180)).filter(Boolean);
  }
  if (updates.steps !== undefined) {
    payload.steps = updates.steps.slice(0, 20).map((s) => clampStr(s, 195)).filter(Boolean);
  }
  if (updates.imageCategory !== undefined) payload.imageCategory = updates.imageCategory;
  if (updates.status !== undefined) payload.status = updates.status;

  try {
    await updateDoc(doc(db, 'households', householdId, 'weeklyPlan', planId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWeeklyPlanEntry(
  householdId: string,
  planId: string
): Promise<void> {
  const path = `households/${householdId}/weeklyPlan/${planId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'weeklyPlan', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// PERSISTENT HOUSEHOLD MEMORY (Tomatito Shared Home Memory)
// ---------------------------------------------------------------------------
export const HOUSEHOLD_MEMORY_DOC_ID = 'profile';

function sanitizeStringList(list: string[] | undefined, maxItems: number, maxLen = 120): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = clampStr(String(raw ?? ''), maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export async function saveHouseholdMemory(
  household: Household,
  uid: string,
  existingMemory: HouseholdMemory | null,
  updates: Partial<
    Pick<
      HouseholdMemory,
      | 'favoriteDishes'
      | 'dislikedDishes'
      | 'cookingStyle'
      | 'stapleIngredients'
      | 'availableCookingMinutes'
      | 'budgetLevel'
      | 'menuPreferences'
      | 'proactiveFrequency'
    >
  >
): Promise<void> {
  const path = `households/${household.id}/memory/${HOUSEHOLD_MEMORY_DOC_ID}`;
  const memRef = doc(db, 'households', household.id, 'memory', HOUSEHOLD_MEMORY_DOC_ID);
  const now = serverTimestamp();

  const merged = {
    favoriteDishes:
      updates.favoriteDishes !== undefined
        ? sanitizeStringList(updates.favoriteDishes, 30, 120)
        : sanitizeStringList(existingMemory?.favoriteDishes ?? DEFAULT_HOUSEHOLD_MEMORY.favoriteDishes, 30, 120),
    dislikedDishes:
      updates.dislikedDishes !== undefined
        ? sanitizeStringList(updates.dislikedDishes, 30, 120)
        : sanitizeStringList(existingMemory?.dislikedDishes ?? DEFAULT_HOUSEHOLD_MEMORY.dislikedDishes, 30, 120),
    cookingStyle:
      updates.cookingStyle !== undefined
        ? clampStr(updates.cookingStyle, 300)
        : clampStr(existingMemory?.cookingStyle ?? DEFAULT_HOUSEHOLD_MEMORY.cookingStyle, 300),
    stapleIngredients:
      updates.stapleIngredients !== undefined
        ? sanitizeStringList(updates.stapleIngredients, 40, 100)
        : sanitizeStringList(existingMemory?.stapleIngredients ?? DEFAULT_HOUSEHOLD_MEMORY.stapleIngredients, 40, 100),
    availableCookingMinutes:
      updates.availableCookingMinutes !== undefined
        ? clampNum(updates.availableCookingMinutes, 5, 180)
        : clampNum(existingMemory?.availableCookingMinutes ?? DEFAULT_HOUSEHOLD_MEMORY.availableCookingMinutes, 5, 180),
    budgetLevel:
      updates.budgetLevel ?? existingMemory?.budgetLevel ?? DEFAULT_HOUSEHOLD_MEMORY.budgetLevel,
    menuPreferences:
      updates.menuPreferences !== undefined
        ? clampStr(updates.menuPreferences, 300)
        : clampStr(existingMemory?.menuPreferences ?? DEFAULT_HOUSEHOLD_MEMORY.menuPreferences, 300),
    proactiveFrequency:
      updates.proactiveFrequency ??
      existingMemory?.proactiveFrequency ??
      DEFAULT_HOUSEHOLD_MEMORY.proactiveFrequency,
  };

  try {
    const snap = await getDoc(memRef);
    if (snap.exists()) {
      await updateDoc(memRef, {
        ...merged,
        updatedAt: now,
      });
    } else {
      const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);
      await setDoc(memRef, {
        id: HOUSEHOLD_MEMORY_DOC_ID,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        ...merged,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, existingMemory ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function transferPurchasedItemsToInventory(
  household: Household,
  uid: string,
  itemsToTransfer: ShoppingItem[],
  inventory: InventoryItem[],
  archiveTripNotes?: string
): Promise<{ transferredCount: number }> {
  if (itemsToTransfer.length === 0) return { transferredCount: 0 };
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);

  try {
    const batch = writeBatch(db);
    for (const sItem of itemsToTransfer) {
      const matched =
        inventory.find((i) => i.id === sItem.inventoryItemId) ||
        inventory.find(
          (i) => i.name.trim().toLowerCase() === sItem.name.trim().toLowerCase()
        );
      if (matched) {
        const today = getTodayISO();
        const shouldRefreshExpiry =
          matched.quantity <= 0 || !matched.expiryDate || matched.expiryType === 'ninguna';
        if (shouldRefreshExpiry) {
          const est = estimateShelfLife(matched.name, matched.category, matched.location, today);
          batch.update(doc(db, 'households', household.id, 'inventory', matched.id), {
            quantity: clampNum(matched.quantity + sItem.quantity, 0, 100000),
            purchaseDate: today,
            expiryDate: est.expiryDate,
            expiryType: est.expiryType,
            expiryEstimated: est.days !== null,
            updatedAt: now,
          });
        } else {
          batch.update(doc(db, 'households', household.id, 'inventory', matched.id), {
            quantity: clampNum(matched.quantity + sItem.quantity, 0, 100000),
            updatedAt: now,
          });
        }
      } else {
        const defaults = mapShoppingCategoryToInventoryDefaults(sItem.category);
        const newId = generateSafeId('prod');
        const today = getTodayISO();
        const est = estimateShelfLife(sItem.name, defaults.category, defaults.location, today);
        batch.set(doc(db, 'households', household.id, 'inventory', newId), {
          id: newId,
          householdId: household.id,
          ownerId: household.ownerId,
          memberIds,
          name: clampStr(sItem.name, 100),
          category: defaults.category,
          group: defaults.group,
          quantity: clampNum(sItem.quantity, 0.1, 100000),
          unit: sItem.unit,
          location: defaults.location,
          minQuantity: 1,
          purchaseDate: today,
          expiryDate: est.expiryDate,
          expiryType: est.expiryType,
          expiryEstimated: est.days !== null,
          notes: 'Añadido desde la compra',
          createdAt: now,
          updatedAt: now,
        });
      }

      if (archiveTripNotes !== undefined) {
        batch.delete(doc(db, 'households', household.id, 'shoppingList', sItem.id));
      } else if (!sItem.purchased) {
        batch.update(doc(db, 'households', household.id, 'shoppingList', sItem.id), {
          purchased: true,
          updatedAt: now,
        });
      }
    }

    if (archiveTripNotes !== undefined) {
      const purchaseId = generateSafeId('compra');
      batch.set(doc(db, 'households', household.id, 'purchaseHistory', purchaseId), {
        id: purchaseId,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        recordType: 'lista',
        purchaseDate: getTodayISO(),
        itemCount: Math.min(200, itemsToTransfer.length),
        itemsSummary: itemsToTransfer
          .slice(0, 100)
          .map((i) => clampStr(`${i.name} (${i.quantity} ${i.unit})`, 180)),
        notes: clampStr(archiveTripNotes, 300),
        createdAt: now,
        updatedAt: now,
      });
    }

    await batch.commit();
    return { transferredCount: itemsToTransfer.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `households/${household.id}/shoppingList`);
  }
}

export interface TicketSaveMetadata {
  storeName: string;
  storeAddress?: string;
  purchaseDate: string;
  purchaseTime?: string;
  registerNumber?: string;
  cashierName?: string;
  terminalId?: string;
  website?: string;
  qrCodeText?: string;
  invoiceNumber?: string;
  paymentMethod?: string;
  totalAmount: number | null;
  taxBreakdown?: ReceiptTaxLine[];
  receiptPhotoDataUrl?: string;
  saveToHistory: boolean;
}

function sanitizeTaxBreakdown(lines?: ReceiptTaxLine[]): ReceiptTaxLine[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .slice(0, 10)
    .map((line) => ({
      ratePercent:
        typeof line.ratePercent === 'number' && Number.isFinite(line.ratePercent)
          ? clampNum(line.ratePercent, 0, 100)
          : null,
      baseAmount:
        typeof line.baseAmount === 'number' && Number.isFinite(line.baseAmount)
          ? clampNum(line.baseAmount, 0, 100000)
          : null,
      vatAmount:
        typeof line.vatAmount === 'number' && Number.isFinite(line.vatAmount)
          ? clampNum(line.vatAmount, 0, 100000)
          : null,
    }))
    .filter(
      (line) =>
        line.ratePercent !== null || line.baseAmount !== null || line.vatAmount !== null
    );
}

export async function saveTicketProductsAndHistory(
  household: Household,
  uid: string,
  inventory: InventoryItem[],
  entries: Array<{
    matchedInventoryId?: string;
    name: string;
    category: string;
    group: ProductGroup;
    quantity: number;
    unit: UnitType;
    location: StorageLocation;
    notes: string;
  }>,
  ticketMeta: TicketSaveMetadata
): Promise<{ added: number; updated: number; purchaseId?: string }> {
  if (entries.length === 0 && !ticketMeta.saveToHistory) {
    return { added: 0, updated: 0 };
  }
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);
  let added = 0;
  let updated = 0;
  let createdPurchaseId: string | undefined;

  try {
    const batch = writeBatch(db);
    for (const entry of entries) {
      const existing =
        (entry.matchedInventoryId && inventory.find((i) => i.id === entry.matchedInventoryId)) ||
        inventory.find(
          (i) => i.name.trim().toLowerCase() === entry.name.trim().toLowerCase()
        );

      const ticketDate =
        ticketMeta.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(ticketMeta.purchaseDate)
          ? ticketMeta.purchaseDate
          : getTodayISO();

      if (existing) {
        const shouldRefreshExpiry =
          existing.quantity <= 0 || !existing.expiryDate || existing.expiryType === 'ninguna';
        if (shouldRefreshExpiry) {
          const est = estimateShelfLife(
            existing.name,
            existing.category,
            existing.location,
            ticketDate
          );
          batch.update(doc(db, 'households', household.id, 'inventory', existing.id), {
            quantity: clampNum(existing.quantity + entry.quantity, 0, 100000),
            purchaseDate: ticketDate,
            expiryDate: est.expiryDate,
            expiryType: est.expiryType,
            expiryEstimated: est.days !== null,
            updatedAt: now,
          });
        } else {
          batch.update(doc(db, 'households', household.id, 'inventory', existing.id), {
            quantity: clampNum(existing.quantity + entry.quantity, 0, 100000),
            updatedAt: now,
          });
        }
        updated++;
      } else {
        const id = generateSafeId('prod');
        const est = estimateShelfLife(entry.name, entry.category, entry.location, ticketDate);
        batch.set(doc(db, 'households', household.id, 'inventory', id), {
          id,
          householdId: household.id,
          ownerId: household.ownerId,
          memberIds,
          name: clampStr(entry.name, 100) || 'Producto',
          category: clampStr(entry.category, 40) || 'Otros alimentos',
          group: entry.group,
          quantity: clampNum(entry.quantity, 0.1, 100000),
          unit: entry.unit,
          location: entry.location,
          minQuantity: 1,
          purchaseDate: ticketDate,
          expiryDate: est.expiryDate,
          expiryType: est.expiryType,
          expiryEstimated: est.days !== null,
          notes: clampStr(entry.notes, 300),
          createdAt: now,
          updatedAt: now,
        });
        added++;
      }
    }

    if (ticketMeta.saveToHistory) {
      const purchaseId = generateSafeId('ticket');
      createdPurchaseId = purchaseId;
      const normalizedDate =
        ticketMeta.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(ticketMeta.purchaseDate)
          ? ticketMeta.purchaseDate
          : getTodayISO();
      const storeName = clampStr(ticketMeta.storeName, 100);
      const totalLabel =
        typeof ticketMeta.totalAmount === 'number' && Number.isFinite(ticketMeta.totalAmount)
          ? ` · Total: ${ticketMeta.totalAmount.toFixed(2)} €`
          : '';
      const validPhoto =
        typeof ticketMeta.receiptPhotoDataUrl === 'string' &&
        ticketMeta.receiptPhotoDataUrl.startsWith('data:image/') &&
        ticketMeta.receiptPhotoDataUrl.length <= 420_000
          ? ticketMeta.receiptPhotoDataUrl
          : '';
      const sanitizedTaxes = sanitizeTaxBreakdown(ticketMeta.taxBreakdown);

      const historyDoc: Record<string, unknown> = {
        id: purchaseId,
        householdId: household.id,
        ownerId: household.ownerId,
        memberIds,
        recordType: 'ticket',
        purchaseDate: normalizedDate,
        purchaseTime: clampStr(ticketMeta.purchaseTime, 10),
        itemCount: Math.min(200, Math.max(0, entries.length)),
        itemsSummary:
          entries.length > 0
            ? entries
                .slice(0, 100)
                .map((e) => clampStr(`${e.name} (${e.quantity} ${e.unit})`, 180))
            : ['Ticket archivado'],
        notes: clampStr(`Ticket: ${storeName || 'Supermercado'}${totalLabel}`, 300),
        storeName,
        storeAddress: clampStr(ticketMeta.storeAddress, 220),
        registerNumber: clampStr(ticketMeta.registerNumber, 40),
        cashierName: clampStr(ticketMeta.cashierName, 80),
        terminalId: clampStr(ticketMeta.terminalId, 60),
        website: clampStr(ticketMeta.website, 200),
        qrCodeText: clampStr(ticketMeta.qrCodeText, 500),
        invoiceNumber: clampStr(ticketMeta.invoiceNumber, 80),
        paymentMethod: clampStr(ticketMeta.paymentMethod, 60),
        totalAmount:
          typeof ticketMeta.totalAmount === 'number' && Number.isFinite(ticketMeta.totalAmount)
            ? clampNum(ticketMeta.totalAmount, 0, 100000)
            : null,
        taxBreakdown: sanitizedTaxes,
        hasReceiptPhoto: Boolean(validPhoto),
        createdAt: now,
        updatedAt: now,
      };

      batch.set(
        doc(db, 'households', household.id, 'purchaseHistory', purchaseId),
        historyDoc
      );

      if (validPhoto) {
        batch.set(doc(db, 'households', household.id, 'receiptPhotos', purchaseId), {
          id: purchaseId,
          householdId: household.id,
          ownerId: household.ownerId,
          memberIds,
          purchaseId,
          purchaseDate: normalizedDate,
          storeName,
          imageDataUrl: validPhoto,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await batch.commit();
    return { added, updated, purchaseId: createdPurchaseId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `households/${household.id}/purchaseHistory`);
  }
}

export async function getReceiptPhoto(
  householdId: string,
  purchaseId: string
): Promise<ReceiptPhotoDoc | null> {
  const path = `households/${householdId}/receiptPhotos/${purchaseId}`;
  try {
    const snap = await getDoc(doc(db, 'households', householdId, 'receiptPhotos', purchaseId));
    if (!snap.exists()) return null;
    return snap.data() as ReceiptPhotoDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function attachReceiptPhotoAndMetadataToPurchase(
  household: Household,
  uid: string,
  purchaseId: string,
  ticketMeta: Omit<TicketSaveMetadata, 'saveToHistory'>
): Promise<void> {
  const path = `households/${household.id}/purchaseHistory/${purchaseId}`;
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);
  const normalizedDate =
    ticketMeta.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(ticketMeta.purchaseDate)
      ? ticketMeta.purchaseDate
      : getTodayISO();
  const storeName = clampStr(ticketMeta.storeName, 100);
  const totalLabel =
    typeof ticketMeta.totalAmount === 'number' && Number.isFinite(ticketMeta.totalAmount)
      ? ` · Total: ${ticketMeta.totalAmount.toFixed(2)} €`
      : '';
  const validPhoto =
    typeof ticketMeta.receiptPhotoDataUrl === 'string' &&
    ticketMeta.receiptPhotoDataUrl.startsWith('data:image/') &&
    ticketMeta.receiptPhotoDataUrl.length <= 420_000
      ? ticketMeta.receiptPhotoDataUrl
      : '';
  const sanitizedTaxes = sanitizeTaxBreakdown(ticketMeta.taxBreakdown);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'households', household.id, 'purchaseHistory', purchaseId), {
      recordType: 'ticket',
      purchaseDate: normalizedDate,
      purchaseTime: clampStr(ticketMeta.purchaseTime, 10),
      notes: clampStr(`Ticket: ${storeName || 'Supermercado'}${totalLabel}`, 300),
      storeName,
      storeAddress: clampStr(ticketMeta.storeAddress, 220),
      registerNumber: clampStr(ticketMeta.registerNumber, 40),
      cashierName: clampStr(ticketMeta.cashierName, 80),
      terminalId: clampStr(ticketMeta.terminalId, 60),
      website: clampStr(ticketMeta.website, 200),
      qrCodeText: clampStr(ticketMeta.qrCodeText, 500),
      invoiceNumber: clampStr(ticketMeta.invoiceNumber, 80),
      paymentMethod: clampStr(ticketMeta.paymentMethod, 60),
      totalAmount:
        typeof ticketMeta.totalAmount === 'number' && Number.isFinite(ticketMeta.totalAmount)
          ? clampNum(ticketMeta.totalAmount, 0, 100000)
          : null,
      taxBreakdown: sanitizedTaxes,
      hasReceiptPhoto: Boolean(validPhoto),
      updatedAt: now,
    });

    if (validPhoto) {
      const photoRef = doc(db, 'households', household.id, 'receiptPhotos', purchaseId);
      const existingPhoto = await getDoc(photoRef);
      if (existingPhoto.exists()) {
        batch.update(photoRef, {
          purchaseDate: normalizedDate,
          storeName,
          imageDataUrl: validPhoto,
          updatedAt: now,
        });
      } else {
        batch.set(photoRef, {
          id: purchaseId,
          householdId: household.id,
          ownerId: household.ownerId,
          memberIds,
          purchaseId,
          purchaseDate: normalizedDate,
          storeName,
          imageDataUrl: validPhoto,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePurchaseHistoryEntry(
  householdId: string,
  purchaseId: string,
  hasReceiptPhoto?: boolean
): Promise<void> {
  const path = `households/${householdId}/purchaseHistory/${purchaseId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'households', householdId, 'purchaseHistory', purchaseId));
    if (hasReceiptPhoto) {
      batch.delete(doc(db, 'households', householdId, 'receiptPhotos', purchaseId));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// BACKUP RESTORE & ACCOUNT DATA DELETION
// ---------------------------------------------------------------------------
export interface HouseholdBackupPayload {
  version: number;
  exportedAt: string;
  household?: Partial<Household>;
  memory?: Partial<HouseholdMemory>;
  inventory?: Partial<InventoryItem>[];
  meals?: Partial<MealRecord>[];
  shoppingList?: Partial<ShoppingItem>[];
  weeklyPlan?: Partial<WeeklyMealPlan>[];
  purchaseHistory?: Partial<PurchaseHistory>[];
}

const VALID_UNIT_SET = new Set<string>(UNITS);
const VALID_LOCATION_SET = new Set<string>(LOCATIONS.map((l) => l.id));
const VALID_EXPIRY_TYPE_SET = new Set<string>(['ninguna', 'caducidad', 'consumo_preferente']);
const VALID_MEAL_SLOT_SET = new Set<string>(['desayuno', 'comida', 'cena']);
const VALID_IMAGE_CATEGORY_SET = new Set<string>(['carne', 'pescado', 'huevos', 'cuchara']);
const VALID_SHOPPING_CATEGORY_SET = new Set<string>(SHOPPING_CATEGORIES);
const VALID_SHOPPING_SOURCE_SET = new Set<string>(['inventario', 'receta', 'manual']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeIsoDate(val: string | undefined | null, fallback: string): string {
  const s = clampStr(val, 10);
  return ISO_DATE_RE.test(s) ? s : fallback;
}

export async function restoreBackupData(
  household: Household,
  uid: string,
  backup: HouseholdBackupPayload
): Promise<{ importedCount: number }> {
  const now = serverTimestamp();
  const memberIds = Array.from(new Set([household.ownerId, uid])).slice(0, 10);
  let importedCount = 0;

  try {
    if (backup.household) {
      await updateHouseholdSettings(household.id, {
        name: backup.household.name,
        memberName: backup.household.memberName,
        peopleCount: backup.household.peopleCount,
        dietaryPreferences: backup.household.dietaryPreferences,
        allergies: backup.household.allergies,
        dislikedFoods: backup.household.dislikedFoods,
        defaultLocation: backup.household.defaultLocation,
        repeatIntervalDays: backup.household.repeatIntervalDays,
      });
    }

    if (backup.memory) {
      await saveHouseholdMemory(household, uid, null, {
        favoriteDishes: backup.memory.favoriteDishes,
        dislikedDishes: backup.memory.dislikedDishes,
        cookingStyle: backup.memory.cookingStyle,
        stapleIngredients: backup.memory.stapleIngredients,
        availableCookingMinutes: backup.memory.availableCookingMinutes,
        budgetLevel: backup.memory.budgetLevel,
        menuPreferences: backup.memory.menuPreferences,
        proactiveFrequency: backup.memory.proactiveFrequency,
      });
    }

    const pendingWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];

    if (Array.isArray(backup.inventory)) {
      for (const item of backup.inventory.slice(0, 150)) {
        const cleanName = clampStr(item.name, 100);
        if (!cleanName) continue;
        const id = generateSafeId('prod');
        const safeUnit: UnitType = VALID_UNIT_SET.has(String(item.unit))
          ? (item.unit as UnitType)
          : 'unidades';
        const safeLocation: StorageLocation = VALID_LOCATION_SET.has(String(item.location))
          ? (item.location as StorageLocation)
          : 'despensa';
        const safeExpiryType: ExpiryType = VALID_EXPIRY_TYPE_SET.has(String(item.expiryType))
          ? (item.expiryType as ExpiryType)
          : 'ninguna';
        const safeExpiryDate = sanitizeIsoDate(item.expiryDate, '');
        pendingWrites.push({
          ref: doc(db, 'households', household.id, 'inventory', id),
          data: {
            id,
            householdId: household.id,
            ownerId: household.ownerId,
            memberIds,
            name: cleanName,
            category: clampStr(item.category || 'Otros alimentos', 40) || 'Otros alimentos',
            group: item.group === 'hogar' ? 'hogar' : 'alimentacion',
            quantity: clampNum(item.quantity ?? 1, 0, 100000),
            unit: safeUnit,
            location: safeLocation,
            minQuantity: clampNum(item.minQuantity ?? 1, 0, 100000),
            expiryDate: safeExpiryDate,
            expiryType: safeExpiryDate ? safeExpiryType : 'ninguna',
            notes: clampStr(item.notes || '', 300),
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    }

    if (Array.isArray(backup.meals)) {
      for (const meal of backup.meals.slice(0, 100)) {
        const cleanDish = clampStr(meal.dishName, 120);
        if (!cleanDish) continue;
        const id = generateSafeId('meal');
        const safeMealType: MealSlot = VALID_MEAL_SLOT_SET.has(String(meal.mealType))
          ? (meal.mealType as MealSlot)
          : 'comida';
        const safeImageCategory: ImageCategory = VALID_IMAGE_CATEGORY_SET.has(
          String(meal.imageCategory)
        )
          ? (meal.imageCategory as ImageCategory)
          : 'cuchara';
        pendingWrites.push({
          ref: doc(db, 'households', household.id, 'meals', id),
          data: {
            id,
            householdId: household.id,
            ownerId: household.ownerId,
            memberIds,
            dishName: cleanDish,
            mealDate: sanitizeIsoDate(meal.mealDate, getTodayISO()),
            mealType: safeMealType,
            mainIngredients: Array.isArray(meal.mainIngredients)
              ? meal.mainIngredients
                  .slice(0, 15)
                  .map((s) => clampStr(String(s), 100))
                  .filter(Boolean)
              : [],
            servings: clampNum(meal.servings ?? 2, 1, 20),
            recipeSummary: clampStr(meal.recipeSummary || '', 2000),
            imageCategory: safeImageCategory,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    }

    if (Array.isArray(backup.shoppingList)) {
      for (const item of backup.shoppingList.slice(0, 100)) {
        const cleanName = clampStr(item.name, 100);
        if (!cleanName) continue;
        const id = generateSafeId('shop');
        const safeUnit: UnitType = VALID_UNIT_SET.has(String(item.unit))
          ? (item.unit as UnitType)
          : 'unidades';
        const safeCategory: ShoppingCategory = VALID_SHOPPING_CATEGORY_SET.has(
          String(item.category)
        )
          ? (item.category as ShoppingCategory)
          : 'Otros';
        const safeSource = VALID_SHOPPING_SOURCE_SET.has(String(item.source))
          ? (item.source as 'inventario' | 'receta' | 'manual')
          : 'manual';
        pendingWrites.push({
          ref: doc(db, 'households', household.id, 'shoppingList', id),
          data: {
            id,
            householdId: household.id,
            ownerId: household.ownerId,
            memberIds,
            name: cleanName,
            category: safeCategory,
            quantity: clampNum(item.quantity ?? 1, 0.1, 100000),
            unit: safeUnit,
            source: safeSource,
            inventoryItemId: '',
            purchased: Boolean(item.purchased),
            notes: clampStr(item.notes || '', 200),
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < pendingWrites.length; i += CHUNK_SIZE) {
      const slice = pendingWrites.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const entry of slice) {
        batch.set(entry.ref, entry.data);
      }
      await batch.commit();
      importedCount += slice.length;
    }

    return { importedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `households/${household.id}`);
  }
}

export async function deleteAllHouseholdData(
  householdId: string,
  _uid: string
): Promise<void> {
  void _uid;
  const subcollections = [
    'inventory',
    'meals',
    'weeklyPlan',
    'shoppingList',
    'purchaseHistory',
    'receiptPhotos',
  ];

  try {
    const CHUNK_SIZE = 400;
    for (const sub of subcollections) {
      const q = query(
        collection(db, 'households', householdId, sub),
        where('householdId', '==', householdId)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        for (let i = 0; i < snap.docs.length; i += CHUNK_SIZE) {
          const batch = writeBatch(db);
          snap.docs.slice(i, i + CHUNK_SIZE).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
    }

    // Memory & Conversation subcollections forbid list queries by design; delete known documents directly
    const memoryRef = doc(db, 'households', householdId, 'memory', HOUSEHOLD_MEMORY_DOC_ID);
    const memorySnap = await getDoc(memoryRef);
    if (memorySnap.exists()) {
      await deleteDoc(memoryRef);
    }

    const convRef = doc(db, 'households', householdId, 'conversations', TOMATITO_CONVERSATION_DOC_ID);
    const convSnap = await getDoc(convRef);
    if (convSnap.exists()) {
      await deleteDoc(convRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `households/${householdId}`);
  }
}

export async function backfillMissingExpiries(
  householdId: string,
  inventory: InventoryItem[]
): Promise<number> {
  const candidates = inventory
    .map((item) => ({ item, resolved: resolveItemExpiry(item) }))
    .filter(
      ({ item, resolved }) =>
        item.quantity > 0 &&
        resolved.isLegacyFallback &&
        Boolean(resolved.expiryDate)
    );

  if (candidates.length === 0) return 0;

  const path = `households/${householdId}/inventory`;
  const now = serverTimestamp();

  try {
    // Commit in chunks of 350 to stay safely below Firestore's 500 writes/batch limit
    let updated = 0;
    for (let i = 0; i < candidates.length; i += 350) {
      const slice = candidates.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const { item, resolved } of slice) {
        batch.update(doc(db, 'households', householdId, 'inventory', item.id), {
          purchaseDate: clampStr(resolved.purchaseDate, 10),
          expiryDate: clampStr(resolved.expiryDate, 10),
          expiryType: resolved.expiryType,
          expiryEstimated: true,
          updatedAt: now,
        });
        updated++;
      }
      await batch.commit();
    }
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

