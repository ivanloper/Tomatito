'use client';

import React, { useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import {
  Save,
  Download,
  Upload,
  Trash2,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Shield,
  Volume2,
  Square,
  Bell,
  BellOff,
  BellRing,
  Smartphone,
  Home,
  Plus,
  Check,
  Leaf,
  Sprout,
  Wheat,
  Milk,
  Egg,
  Fish,
  Heart,
  Sparkles,
  Sun,
  Clock,
  MapPin,
  Building2,
  ArrowRight,
  Loader2,
  User,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import {
  BudgetLevel,
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  ProactiveFrequency,
  PurchaseHistory,
  ShoppingItem,
  WeeklyMealPlan,
  getTodayISO,
} from '@/lib/types';
import {
  HouseholdBackupPayload,
  deleteAllHouseholdData,
  restoreBackupData,
  saveHouseholdMemory,
  updateHouseholdSettings,
} from '@/lib/household-service';
import { PWAInstallButton } from './PWAInstallButton';
import { TomatitoAvatar } from './TomatitoAvatar';
import { useVoiceAssistant } from '@/hooks/useVoiceAssistant';
import { saveVoicePrefs } from '@/lib/voice-preferences';
import {
  SUGGESTED_STAPLE_OPTIONS,
  normalizeSpanishText,
} from '@/lib/nutrition-engine';
import {
  ExpiryNotificationPrefs,
  RemotePushStatus,
  fetchRemotePushStatus,
  findExpiringItemsForAlert,
  getNotificationEnvironment,
  loadExpiryNotificationPrefs,
  registerRemoteWebPush,
  requestExpiryNotificationPermission,
  saveExpiryNotificationPrefs,
  sendRemoteTestPush,
  syncInventoryToRemotePush,
  unregisterRemoteWebPush,
} from '@/lib/expiry-notifications';
import {
  Button,
  FieldInput,
  FieldLabel,
  FieldSelect,
  PageHeader,
  QuantityStepper,
  SectionHeader,
  StatusBanner,
  SurfaceCard,
} from './ui/primitives';
import type { AppSection } from './HomeView';

interface SettingsViewProps {
  household: Household;
  households?: Household[];
  switchingHousehold?: boolean;
  uid: string;
  userEmail: string;
  memory?: HouseholdMemory | null;
  personalNotes?: string;
  inventory: InventoryItem[];
  meals: MealRecord[];
  shoppingList: ShoppingItem[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
  onNotify: (msg: string) => void;
  onSwitchHousehold?: (targetId: string) => Promise<void>;
  onSavePersonalNotes?: (notes: string) => Promise<void>;
  onNavigate?: (section: AppSection) => void;
}

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const DIETARY_CHIP_OPTIONS = [
  { label: 'Sin gluten', icon: Wheat },
  { label: 'Sin lactosa', icon: Milk },
  { label: 'Vegetariana', icon: Leaf },
  { label: 'Vegana', icon: Sprout },
  { label: 'Sin huevo', icon: Egg },
  { label: 'Sin marisco', icon: Fish },
  { label: 'Baja en sal', icon: Heart },
  { label: 'Sin azúcar añadido', icon: Sparkles },
  { label: 'Ligera', icon: Sun },
  { label: 'Rápida y sencilla', icon: Clock },
] as const;

const CUISINE_CARD_OPTIONS = [
  { label: 'Mediterránea', desc: 'Aceite de oliva, verduras y pescado' },
  { label: 'Casera tradicional', desc: 'Recetas de siempre y cuchara' },
  { label: 'Ligera y saludable', desc: 'Plancha, horno y ensaladas' },
  { label: 'Rápida de diario', desc: 'Listo en 15–20 minutos' },
  { label: 'Italiana y pasta', desc: 'Pastas, arroces y salteados' },
  { label: 'Guisos y legumbres', desc: 'Platos completos de olla' },
] as const;

function splitCommaItems(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function SettingsView({
  household,
  households = [],
  switchingHousehold = false,
  uid,
  userEmail,
  memory = null,
  personalNotes = '',
  inventory,
  meals,
  shoppingList,
  weeklyPlan,
  purchaseHistory,
  onNotify,
  onSwitchHousehold,
  onSavePersonalNotes,
  onNavigate,
}: SettingsViewProps) {
  const [memberName, setMemberName] = useState(household.memberName || '');
  const [houseName, setHouseName] = useState(household.name || 'Mi casa');
  const [peopleCount, setPeopleCount] = useState(household.peopleCount || 2);
  const [dietaryPreferences, setDietaryPreferences] = useState(household.dietaryPreferences || '');
  const [allergies, setAllergies] = useState(household.allergies || '');
  const [newAllergyInput, setNewAllergyInput] = useState('');
  const [selectedCuisines, setSelectedCuisines] = useState<string[]>(() => {
    const existing = splitCommaItems(memory?.cookingStyle || '');
    if (existing.length > 0) return existing;
    const fromDiet = splitCommaItems(household.dietaryPreferences || '').filter((item) =>
      CUISINE_CARD_OPTIONS.some(
        (c) => normalizeSpanishText(c.label) === normalizeSpanishText(item)
      )
    );
    return fromDiet;
  });
  const [dislikedFoods, setDislikedFoods] = useState(household.dislikedFoods || '');
  const [defaultLocation, setDefaultLocation] = useState(
    household.address || household.defaultLocation || ''
  );
  const [repeatIntervalDays, setRepeatIntervalDays] = useState(household.repeatIntervalDays || 14);
  const [personalNotesEdited, setPersonalNotesEdited] = useState<string | null>(null);
  const personalNotesDraft = personalNotesEdited ?? personalNotes;
  const setPersonalNotesDraft = (next: string) => setPersonalNotesEdited(next);
  const [savingPersonalNotes, setSavingPersonalNotes] = useState(false);

  const handleSavePersonalNotesForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSavePersonalNotes) return;
    setSavingPersonalNotes(true);
    try {
      await onSavePersonalNotes(personalNotesDraft);
      setPersonalNotesEdited(null);
    } finally {
      setSavingPersonalNotes(false);
    }
  };

  const dietaryList = splitCommaItems(dietaryPreferences);
  const allergyList = splitCommaItems(allergies);

  const toggleDietaryChip = (label: string) => {
    const normTarget = normalizeSpanishText(label);
    const exists = dietaryList.some((item) => normalizeSpanishText(item) === normTarget);
    const next = exists
      ? dietaryList.filter((item) => normalizeSpanishText(item) !== normTarget)
      : [...dietaryList, label];
    setDietaryPreferences(next.join(', '));
  };

  const handleAddAllergy = () => {
    const cleaned = newAllergyInput.trim();
    if (!cleaned) return;
    const normNew = normalizeSpanishText(cleaned);
    if (!allergyList.some((item) => normalizeSpanishText(item) === normNew)) {
      setAllergies([...allergyList, cleaned].join(', '));
    }
    setNewAllergyInput('');
  };

  const handleRemoveAllergy = (target: string) => {
    const normTarget = normalizeSpanishText(target);
    setAllergies(
      allergyList.filter((item) => normalizeSpanishText(item) !== normTarget).join(', ')
    );
  };

  const toggleCuisineCard = (label: string) => {
    const normTarget = normalizeSpanishText(label);
    setSelectedCuisines((prev) => {
      const exists = prev.some((item) => normalizeSpanishText(item) === normTarget);
      return exists
        ? prev.filter((item) => normalizeSpanishText(item) !== normTarget)
        : [...prev, label];
    });
  };

  const memorySyncKey = memory
    ? [
        (memory.favoriteDishes || []).join('|'),
        (memory.dislikedDishes || []).join('|'),
        (memory.stapleIngredients || []).join('|'),
        memory.cookingStyle || '',
        memory.availableCookingMinutes || 35,
        memory.budgetLevel || 'equilibrado',
        memory.menuPreferences || '',
        memory.proactiveFrequency || 'diaria',
      ].join('::')
    : 'default';

  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateHouseholdSettings(household.id, {
        memberName,
        name: houseName,
        peopleCount,
        dietaryPreferences,
        allergies,
        dislikedFoods,
        defaultLocation,
        address: defaultLocation,
        repeatIntervalDays,
      });
      if (selectedCuisines.length > 0 || memory?.cookingStyle) {
        await saveHouseholdMemory(household, uid, memory, {
          cookingStyle: selectedCuisines.join(', '),
        });
      }
      onNotify('Tus ajustes se han guardado correctamente.');
    } catch {
      onNotify('No se pudieron guardar los ajustes. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const today = getTodayISO();

  const handleExportInventory = () => {
    downloadJsonFile(`la-casa-en-orden-inventario-${today}.json`, {
      version: 1,
      exportedAt: new Date().toISOString(),
      inventory,
    });
    onNotify('Copia del inventario descargada.');
  };

  const handleExportMeals = () => {
    downloadJsonFile(`la-casa-en-orden-comidas-${today}.json`, {
      version: 1,
      exportedAt: new Date().toISOString(),
      meals,
      weeklyPlan,
    });
    onNotify('Copia del historial de comidas descargada.');
  };

  const handleExportShopping = () => {
    downloadJsonFile(`la-casa-en-orden-compra-${today}.json`, {
      version: 1,
      exportedAt: new Date().toISOString(),
      shoppingList,
      purchaseHistory,
    });
    onNotify('Copia de la lista de compra descargada.');
  };

  const handleExportFull = () => {
    const payload: HouseholdBackupPayload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      household,
      ...(memory ? { memory } : {}),
      inventory,
      meals,
      shoppingList,
      weeklyPlan,
      purchaseHistory,
    };
    downloadJsonFile(`mi-casa-copia-completa-${today}.json`, payload);
    onNotify('Copia de seguridad completa descargada.');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoring(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as HouseholdBackupPayload;
      if (!parsed || typeof parsed !== 'object') {
        onNotify('El archivo seleccionado no es una copia de seguridad válida.');
        return;
      }
      const { importedCount } = await restoreBackupData(household, uid, parsed);
      onNotify(`Copia recuperada correctamente (${importedCount} registros importados).`);
    } catch {
      onNotify('No se pudo leer el archivo de copia de seguridad. Comprueba que sea un archivo .json válido.');
    } finally {
      setRestoring(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeleteAll = async () => {
    setDeletingAll(true);
    try {
      await deleteAllHouseholdData(household.id, uid);
      setConfirmDeleteStep(false);
      onNotify('Se han eliminado todos los productos, comidas y listas de tu casa.');
    } catch {
      onNotify('No se pudieron borrar todos los datos en este momento. Inténtalo de nuevo.');
    } finally {
      setDeletingAll(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title={`Ajustes de ${household.name}`}
        description="Personaliza tus preferencias para que las recetas, avisos y búsquedas se adapten a este hogar."
      />

      {households.length > 1 && (
        <SurfaceCard padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionHeader
              icon={<Building2 className="h-5 w-5" />}
              title="¿En qué casa estás?"
              description="Cambia de hogar cuando lo necesites. Cada casa mantiene su despensa, compra, menús y memoria de Tomatito completamente separados."
            />
            {onNavigate && (
              <Button
                type="button"
                variant="tonal"
                size="sm"
                onClick={() => onNavigate('casas')}
              >
                <span>Ver mis casas</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {households.map((h) => {
              const isActive = h.id === household.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  disabled={switchingHousehold || isActive}
                  onClick={() => onSwitchHousehold?.(h.id)}
                  aria-pressed={isActive}
                  className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] ${
                    isActive
                      ? 'border-brand bg-brand-soft/65 shadow-[0_2px_10px_rgba(15,107,74,0.12)] cursor-default'
                      : 'border-line bg-surface hover:border-brand-line hover:bg-canvas/80 cursor-pointer'
                  } disabled:opacity-80`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      isActive ? 'bg-brand text-white' : 'bg-surface-subtle text-navy'
                    }`}
                  >
                    {switchingHousehold && !isActive ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Home className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-extrabold text-navy truncate">
                        {h.name}
                      </span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-white shrink-0">
                          <Check className="h-3 w-3" strokeWidth={3} />
                          Activa
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted truncate">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{h.address || h.defaultLocation || h.city}</span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      )}

      {households.length > 1 && onSavePersonalNotes && (
        <SurfaceCard
          as="form"
          padding="lg"
          onSubmit={handleSavePersonalNotesForm}
          className="space-y-4"
        >
          <SectionHeader
            icon={<User className="h-5 w-5" />}
            title="Preferencias personales (comunes a tus casas)"
            description="Notas tuyas personales para Tomatito (por ejemplo, estilo de tono o preferencias propias) sin mezclar el inventario ni los menús entre Mutxamel y Madrid."
          />
          <div>
            <FieldLabel htmlFor="settings-personal-notes">
              Notas personales para Tomatito (opcional)
            </FieldLabel>
            <textarea
              id="settings-personal-notes"
              rows={3}
              maxLength={600}
              value={personalNotesDraft}
              onChange={(e) => setPersonalNotesDraft(e.target.value)}
              placeholder="Ej: Entre semana prefiero cenas muy rápidas en menos de 15 min..."
              className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 transition-colors"
            />
            <p className="mt-1 text-xs text-ink-muted tabular-nums">
              {personalNotesDraft.length}/600 caracteres · Solo visible para tu cuenta.
            </p>
          </div>
          <div>
            <Button type="submit" variant="tonal" size="md" disabled={savingPersonalNotes}>
              <Save className="h-4 w-4" />
              <span>{savingPersonalNotes ? 'Guardando...' : 'Guardar preferencias personales'}</span>
            </Button>
          </div>
        </SurfaceCard>
      )}

      {/* Main Household Preferences Form */}
      <SurfaceCard as="form" padding="lg" onSubmit={handleSaveSettings} className="space-y-6">
        <SectionHeader
          icon={<Home className="h-5 w-5" />}
          title="Datos del hogar y alimentación"
          description="Información básica para adaptar saludos, raciones y variedad de menús."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <FieldLabel htmlFor="settings-member-name">Tu nombre (para el saludo)</FieldLabel>
            <FieldInput
              id="settings-member-name"
              type="text"
              maxLength={80}
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Ej: Carmen"
            />
          </div>

          <div>
            <FieldLabel htmlFor="settings-house-name">Nombre del hogar</FieldLabel>
            <FieldInput
              id="settings-house-name"
              type="text"
              maxLength={100}
              value={houseName}
              onChange={(e) => setHouseName(e.target.value)}
              placeholder="Ej: Casa de Carmen"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <FieldLabel>Personas que viven en casa</FieldLabel>
            <QuantityStepper
              value={peopleCount}
              unitLabel={peopleCount === 1 ? 'persona' : 'personas'}
              onDecrement={() => setPeopleCount((c) => Math.max(1, c - 1))}
              onIncrement={() => setPeopleCount((c) => Math.min(20, c + 1))}
              decrementLabel="Reducir personas"
              incrementLabel="Aumentar personas"
            />
          </div>

          <div>
            <FieldLabel>Días sin repetir el mismo plato</FieldLabel>
            <QuantityStepper
              value={repeatIntervalDays}
              unitLabel="días"
              onDecrement={() => setRepeatIntervalDays((d) => Math.max(3, d - 1))}
              onIncrement={() => setRepeatIntervalDays((d) => Math.min(60, d + 1))}
              decrementLabel="Reducir días sin repetir"
              incrementLabel="Aumentar días sin repetir"
            />
          </div>
        </div>

        {/* Figma Screen 4: Interactive Dietary Restriction Icon-Chips */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-ink-secondary">
              Preferencias y restricciones alimentarias
            </p>
            {dietaryList.length > 0 && (
              <span className="text-xs font-semibold text-brand tabular-nums">
                {dietaryList.length} activas
              </span>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-canvas/70 p-3.5 sm:p-4 space-y-3.5">
            <div className="flex flex-wrap gap-2">
              {DIETARY_CHIP_OPTIONS.map(({ label, icon: Icon }) => {
                const selected = dietaryList.some(
                  (item) => normalizeSpanishText(item) === normalizeSpanishText(label)
                );
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleDietaryChip(label)}
                    className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-[background-color,border-color,color,transform,box-shadow] duration-150 active:scale-[0.97] cursor-pointer ${
                      selected
                        ? 'border-brand bg-brand text-white shadow-[0_3px_10px_rgba(15,107,74,0.22)]'
                        : 'border-line bg-surface text-ink-secondary hover:border-brand-line hover:text-navy'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${selected ? 'text-brand-soft' : 'text-ink-muted'}`}
                    />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <FieldLabel htmlFor="settings-dietary">
                Otras preferencias (opcional, separadas por comas)
              </FieldLabel>
              <FieldInput
                id="settings-dietary"
                type="text"
                maxLength={500}
                value={dietaryPreferences}
                onChange={(e) => setDietaryPreferences(e.target.value)}
                placeholder="Ej: Poca sal, dieta mediterránea..."
                className="bg-surface"
              />
            </div>
          </div>
        </div>

        {/* Figma Screen 4: Interactive Allergy Tags + Inline Add Bar */}
        <div className="space-y-3">
          <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-ink-secondary">
            Alergias e intolerancias
          </p>

          <div className="rounded-2xl border border-line bg-canvas/70 p-3.5 sm:p-4 space-y-3">
            {allergyList.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {allergyList.map((allergy) => (
                  <span
                    key={allergy}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-danger-line/70 bg-danger-soft px-3 py-1.5 text-sm font-semibold text-danger"
                  >
                    <span>{allergy}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAllergy(allergy)}
                      aria-label={`Quitar alergia ${allergy}`}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-danger/80 hover:bg-danger/10 hover:text-danger transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-ink-muted">
                No tienes alergias anotadas. Añade cualquiera para que Tomatito las excluya siempre.
              </p>
            )}

            <div className="flex items-center gap-2">
              <FieldInput
                id="settings-allergies"
                type="text"
                maxLength={120}
                value={newAllergyInput}
                onChange={(e) => setNewAllergyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddAllergy();
                  }
                }}
                placeholder="Añadir alergia... (ej: Nueces, marisco)"
                className="bg-surface flex-1"
              />
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleAddAllergy}
                disabled={!newAllergyInput.trim()}
                className="shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Añadir</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Figma Screen 4: 2-Column Selectable Cuisine Preference Cards */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-ink-secondary">
              Estilo de cocina habitual
            </p>
            {selectedCuisines.length > 0 && (
              <span className="text-xs font-semibold text-brand tabular-nums">
                {selectedCuisines.length}{' '}
                {selectedCuisines.length === 1 ? 'seleccionado' : 'seleccionados'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            {CUISINE_CARD_OPTIONS.map((cuisine) => {
              const selected = selectedCuisines.some(
                (item) => normalizeSpanishText(item) === normalizeSpanishText(cuisine.label)
              );
              return (
                <button
                  key={cuisine.label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleCuisineCard(cuisine.label)}
                  className={`relative flex flex-col items-start justify-center rounded-2xl border px-3.5 py-3.5 text-left transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] cursor-pointer ${
                    selected
                      ? 'border-brand bg-brand-soft/65 text-brand-ink shadow-[0_2px_10px_rgba(15,107,74,0.1)]'
                      : 'border-line bg-surface text-navy hover:border-brand-line'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-display text-sm sm:text-[15px] font-extrabold leading-snug">
                      {cuisine.label}
                    </span>
                    {selected && (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                        <Check className="h-3 w-3" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <span
                    className={`mt-1 text-xs leading-snug ${
                      selected ? 'text-brand-ink/80' : 'text-ink-muted'
                    }`}
                  >
                    {cuisine.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="settings-disliked">Alimentos que no gustan</FieldLabel>
          <FieldInput
            id="settings-disliked"
            type="text"
            maxLength={500}
            value={dislikedFoods}
            onChange={(e) => setDislikedFoods(e.target.value)}
            placeholder="Ej: Coliflor, marisco, picante..."
          />
        </div>

        <div>
          <FieldLabel htmlFor="settings-location">
            Dirección, población o código postal habitual (para «Cerca de mí»)
          </FieldLabel>
          <FieldInput
            id="settings-location"
            type="text"
            maxLength={160}
            value={defaultLocation}
            onChange={(e) => setDefaultLocation(e.target.value)}
            placeholder="Ej: Mutxamel, Alicante o Calle de Alfonso Paso 7, Madrid"
          />
          <p className="mt-1.5 text-xs text-ink-muted">
            Es solo texto de referencia para facilitar tus búsquedas en esta casa. Nunca almacenamos coordenadas GPS.
          </p>
        </div>

        <div className="pt-2">
          <Button type="submit" variant="primary" size="lg" disabled={saving}>
            <Save className="h-5 w-5" />
            <span>{saving ? 'Guardando...' : 'Guardar ajustes'}</span>
          </Button>
        </div>
      </SurfaceCard>

      {/* Memoria compartida de Tomatito */}
      <TomatitoMemoryForm
        key={memorySyncKey}
        household={household}
        uid={uid}
        memory={memory}
        onNotify={onNotify}
      />

      {/* Voz de Tomatito */}
      <TomatitoVoiceSettings onNotify={onNotify} />

      {/* Avisos de caducidad en el móvil (PWA) */}
      <ExpiryNotificationSettings
        householdId={household.id}
        householdName={household.name}
        inventory={inventory}
        onNotify={onNotify}
      />

      {/* Install PWA on Phone */}
      <PWAInstallButton variant="card" />

      {/* Backups & Data Control */}
      <SurfaceCard padding="lg" className="space-y-5">
        <SectionHeader
          icon={<Shield className="h-5 w-5" />}
          title="Copias de seguridad y privacidad"
          description={`Tus datos están guardados en tu cuenta privada (${userEmail || 'Cuenta de Google'}). Puedes descargar o recuperar una copia cuando quieras.`}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Button variant="tonal" onClick={handleExportFull} fullWidth>
            <Download className="h-4 w-4" />
            <span>Exportar copia completa</span>
          </Button>
          <Button variant="secondary" onClick={handleExportInventory} fullWidth>
            <Download className="h-4 w-4" />
            <span>Exportar inventario</span>
          </Button>
          <Button variant="secondary" onClick={handleExportMeals} fullWidth>
            <Download className="h-4 w-4" />
            <span>Exportar comidas</span>
          </Button>
          <Button variant="secondary" onClick={handleExportShopping} fullWidth>
            <Download className="h-4 w-4" />
            <span>Exportar lista de compra</span>
          </Button>
        </div>

        <div className="pt-1 flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleRestoreFile}
            className="hidden"
          />
          <Button
            variant="secondary"
            disabled={restoring}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-4 w-4 text-brand" />
            <span>{restoring ? 'Recuperando copia...' : 'Recuperar copia de seguridad (.json)'}</span>
          </Button>
        </div>

        {/* Delete All Data */}
        <div className="pt-5 border-t border-line-subtle">
          {!confirmDeleteStep ? (
            <Button
              variant="ghost"
              onClick={() => setConfirmDeleteStep(true)}
              className="text-danger hover:bg-danger-soft hover:text-danger"
            >
              <Trash2 className="h-4 w-4" />
              <span>Borrar todos los datos de mi casa</span>
            </Button>
          ) : (
            <div className="rounded-2xl bg-danger-soft border border-danger-line p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-danger">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <p className="text-sm font-medium leading-relaxed">
                  Esta acción borrará todo tu inventario, comidas, menú semanal y listas de compra. Te recomendamos descargar una copia de seguridad antes. ¿Seguro que quieres borrarlo todo?
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="secondary" size="sm" onClick={() => setConfirmDeleteStep(false)}>
                  Cancelar
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={deletingAll}
                  onClick={handleDeleteAll}
                >
                  {deletingAll ? 'Borrando...' : 'Sí, borrar todos mis datos'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </SurfaceCard>

      {/* Account Sign Out */}
      <SurfaceCard
        padding="md"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-base font-extrabold text-navy">Sesión iniciada</p>
            <p className="text-sm text-ink-muted truncate">
              {userEmail || 'Cuenta de Google conectada'}
            </p>
          </div>
        </div>
        <Button variant="secondary" onClick={handleSignOut}>
          <LogOut className="h-4 w-4" />
          <span>Cerrar sesión</span>
        </Button>
      </SurfaceCard>
    </div>
  );
}

function TomatitoMemoryForm({
  household,
  uid,
  memory,
  onNotify,
}: {
  household: Household;
  uid: string;
  memory: HouseholdMemory | null;
  onNotify: (msg: string) => void;
}) {
  const [favoriteDishesText, setFavoriteDishesText] = useState(
    (memory?.favoriteDishes || []).join(', ')
  );
  const [dislikedDishesText, setDislikedDishesText] = useState(
    (memory?.dislikedDishes || []).join(', ')
  );
  const [stapleIngredientsText, setStapleIngredientsText] = useState(
    (memory?.stapleIngredients || []).join(', ')
  );
  const [cookingStyle, setCookingStyle] = useState(memory?.cookingStyle || '');
  const [availableCookingMinutes, setAvailableCookingMinutes] = useState(
    memory?.availableCookingMinutes || 35
  );
  const [budgetLevel, setBudgetLevel] = useState<BudgetLevel>(
    memory?.budgetLevel || 'equilibrado'
  );
  const [menuPreferences, setMenuPreferences] = useState(memory?.menuPreferences || '');
  const [proactiveFrequency, setProactiveFrequency] = useState<ProactiveFrequency>(
    memory?.proactiveFrequency || 'diaria'
  );
  const [savingMemory, setSavingMemory] = useState(false);

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMemory(true);
    try {
      const splitList = (val: string) =>
        val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

      await saveHouseholdMemory(household, uid, memory, {
        favoriteDishes: splitList(favoriteDishesText),
        dislikedDishes: splitList(dislikedDishesText),
        stapleIngredients: splitList(stapleIngredientsText),
        cookingStyle,
        availableCookingMinutes,
        budgetLevel,
        menuPreferences,
        proactiveFrequency,
      });
      onNotify('La memoria compartida de Tomatito se ha guardado correctamente.');
    } catch {
      onNotify('No se pudo guardar la memoria de Tomatito. Inténtalo de nuevo.');
    } finally {
      setSavingMemory(false);
    }
  };

  return (
    <SurfaceCard as="form" padding="lg" onSubmit={handleSaveMemory} className="space-y-6">
      <div className="flex items-start gap-3 rounded-2xl bg-cream border border-cream-line p-4">
        <TomatitoAvatar size={44} className="shrink-0" />
        <div className="min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy leading-snug">
            Memoria compartida de Tomatito
          </h2>
          <p className="mt-0.5 text-sm text-ink-secondary leading-relaxed">
            Lo que guardes aquí ayuda a Tomatito a proponerte mejores menús y recetas. Puedes cambiarlo o borrarlo cuando quieras.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div>
          <FieldLabel>Platos favoritos de casa (separados por comas)</FieldLabel>
          <FieldInput
            type="text"
            value={favoriteDishesText}
            onChange={(e) => setFavoriteDishesText(e.target.value)}
            placeholder="Ej: Lentejas, Tortilla de patatas, Salmón al horno"
          />
        </div>

        <div>
          <FieldLabel>Platos que preferís evitar (separados por comas)</FieldLabel>
          <FieldInput
            type="text"
            value={dislikedDishesText}
            onChange={(e) => setDislikedDishesText(e.target.value)}
            placeholder="Ej: Hígado, Frituras pesadas, Callos"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="space-y-2.5">
          <div>
            <FieldLabel>Básicos habituales en vuestra cocina</FieldLabel>
            <FieldInput
              type="text"
              value={stapleIngredientsText}
              onChange={(e) => setStapleIngredientsText(e.target.value)}
              placeholder="Ej: Aceite de oliva, sal, pimienta, ajo, especias, vinagre, harina"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTED_STAPLE_OPTIONS.map((staple) => {
              const currentItems = stapleIngredientsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const isSelected = currentItems.some(
                (item) => normalizeSpanishText(item) === normalizeSpanishText(staple)
              );
              return (
                <button
                  key={staple}
                  type="button"
                  onClick={() => {
                    const next = isSelected
                      ? currentItems.filter(
                          (item) => normalizeSpanishText(item) !== normalizeSpanishText(staple)
                        )
                      : [...currentItems, staple];
                    setStapleIngredientsText(next.join(', '));
                  }}
                  aria-pressed={isSelected}
                  className={`min-h-[42px] rounded-xl border px-3 text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                    isSelected
                      ? 'border-brand bg-brand-soft text-brand-ink'
                      : 'border-line-strong bg-surface-subtle text-ink-secondary hover:bg-surface-muted'
                  }`}
                >
                  {isSelected ? `✓ ${staple}` : `+ ${staple}`}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <FieldLabel>Estilo de cocina preferido</FieldLabel>
          <FieldInput
            type="text"
            maxLength={300}
            value={cookingStyle}
            onChange={(e) => setCookingStyle(e.target.value)}
            placeholder="Ej: Cocina casera mediterránea rápida y ligera"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <FieldLabel>Tiempo habitual para cocinar</FieldLabel>
          <FieldSelect
            value={availableCookingMinutes}
            onChange={(e) => setAvailableCookingMinutes(Number(e.target.value))}
          >
            <option value={20}>Hasta 20 minutos</option>
            <option value={35}>Hasta 35 minutos</option>
            <option value={50}>Hasta 50 minutos</option>
            <option value={75}>Sin prisa (75 min)</option>
          </FieldSelect>
        </div>

        <div>
          <FieldLabel>Nivel de presupuesto</FieldLabel>
          <FieldSelect
            value={budgetLevel}
            onChange={(e) => setBudgetLevel(e.target.value as BudgetLevel)}
          >
            <option value="economico">Económico</option>
            <option value="equilibrado">Equilibrado</option>
            <option value="flexible">Flexible</option>
          </FieldSelect>
        </div>

        <div>
          <FieldLabel>Sugerencias proactivas</FieldLabel>
          <FieldSelect
            value={proactiveFrequency}
            onChange={(e) => setProactiveFrequency(e.target.value as ProactiveFrequency)}
          >
            <option value="diaria">Sugerencias diarias</option>
            <option value="semanal">Resumen semanal</option>
            <option value="solo_urgente">Solo avisos urgentes</option>
            <option value="desactivada">Desactivadas</option>
          </FieldSelect>
        </div>
      </div>

      <div>
        <FieldLabel>Notas para vuestros menús semanales</FieldLabel>
        <FieldInput
          type="text"
          maxLength={300}
          value={menuPreferences}
          onChange={(e) => setMenuPreferences(e.target.value)}
          placeholder="Ej: Cenas ligeras entre semana, pescado dos veces por semana..."
        />
      </div>

      <div className="pt-1">
        <Button type="submit" variant="primary" size="lg" disabled={savingMemory}>
          <Save className="h-5 w-5" />
          <span>{savingMemory ? 'Guardando memoria...' : 'Guardar memoria de Tomatito'}</span>
        </Button>
      </div>
    </SurfaceCard>
  );
}

function TomatitoVoiceSettings({ onNotify }: { onNotify: (msg: string) => void }) {
  const voice = useVoiceAssistant();
  const [draftVoiceURI, setDraftVoiceURI] = useState<string | null>(null);
  const [draftRate, setDraftRate] = useState<number | null>(null);

  const selectedVoiceURI = draftVoiceURI ?? voice.voicePrefs.voiceURI;
  const selectedRate = draftRate ?? voice.voicePrefs.rate;

  const handleTestVoice = () => {
    if (voice.speaking) {
      voice.stopSpeaking();
      return;
    }
    voice.speakSpanish(
      '¡Hola! Soy Tomatito, tu ayudante inteligente de cocina y hogar. ¿Qué te apetece cocinar hoy?',
      { voiceURI: selectedVoiceURI, rate: selectedRate }
    );
  };

  const handleSaveVoice = (e: React.FormEvent) => {
    e.preventDefault();
    saveVoicePrefs({
      voiceURI: selectedVoiceURI,
      rate: selectedRate,
    });
    setDraftVoiceURI(null);
    setDraftRate(null);
    onNotify('La voz de Tomatito se ha guardado en este dispositivo.');
  };

  return (
    <SurfaceCard as="form" padding="lg" onSubmit={handleSaveVoice} className="space-y-5">
      <SectionHeader
        icon={<Volume2 className="h-5 w-5" />}
        title="Voz de Tomatito"
        description="Tomatito solo te contestará en voz alta cuando le hables usando el micrófono. Elige aquí la voz que suene más natural en tu móvil u ordenador y pruébala antes de guardarla."
      />

      {!voice.speechOutputSupported ? (
        <p className="rounded-xl bg-surface-subtle border border-line px-4 py-3 text-sm text-ink-secondary">
          Este navegador no admite reproducción de voz. Podrás seguir usando Tomatito por texto con normalidad.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <FieldLabel>Voz en español</FieldLabel>
              <FieldSelect
                value={selectedVoiceURI}
                onChange={(e) => setDraftVoiceURI(e.target.value)}
              >
                <option value="auto">Automática (la más natural disponible)</option>
                {voice.availableVoices.map((entry) => (
                  <option key={entry.voice.voiceURI} value={entry.voice.voiceURI}>
                    {entry.label}
                  </option>
                ))}
              </FieldSelect>
              <p className="mt-1.5 text-xs text-ink-muted">
                {voice.availableVoices.length > 0
                  ? `${voice.availableVoices.length} voces en español detectadas en este dispositivo (ordenadas de más natural a más básica).`
                  : 'Cargando las voces en español disponibles en tu dispositivo...'}
              </p>
            </div>

            <div>
              <FieldLabel>Ritmo al hablar</FieldLabel>
              <FieldSelect
                value={selectedRate}
                onChange={(e) => setDraftRate(Number(e.target.value))}
              >
                <option value={0.9}>Despacio y pausado</option>
                <option value={1}>Natural (recomendado)</option>
                <option value={1.1}>Un poco más ágil</option>
              </FieldSelect>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button variant="tonal" onClick={handleTestVoice}>
              {voice.speaking ? (
                <>
                  <Square className="h-4 w-4 fill-current" />
                  <span>Detener prueba</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" />
                  <span>Probar voz</span>
                </>
              )}
            </Button>

            <Button type="submit" variant="primary">
              <Save className="h-4 w-4" />
              <span>Guardar voz de Tomatito</span>
            </Button>
          </div>
        </>
      )}
    </SurfaceCard>
  );
}

function ExpiryNotificationSettings({
  householdId,
  householdName,
  inventory,
  onNotify,
}: {
  householdId: string;
  householdName: string;
  inventory: InventoryItem[];
  onNotify: (msg: string) => void;
}) {
  const [prefs, setPrefs] = useState<ExpiryNotificationPrefs>(() => loadExpiryNotificationPrefs());
  const [env, setEnv] = useState(() => getNotificationEnvironment());
  const [remoteStatus, setRemoteStatus] = useState<RemotePushStatus | null>(null);
  const [busyAction, setBusyAction] = useState<'toggle' | 'test-now' | 'test-delay' | null>(null);

  const expiringNow = findExpiringItemsForAlert(inventory, prefs.leadDays);

  useEffect(() => {
    let active = true;
    fetchRemotePushStatus().then((status) => {
      if (active) setRemoteStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshRemoteStatus = async () => {
    const status = await fetchRemotePushStatus();
    setRemoteStatus(status);
  };

  const handleToggleNotifications = async () => {
    setBusyAction('toggle');
    try {
      if (prefs.enabled && env.permission === 'granted') {
        const next = { ...prefs, enabled: false };
        saveExpiryNotificationPrefs(next);
        setPrefs(next);
        await unregisterRemoteWebPush();
        await refreshRemoteStatus();
        onNotify('Avisos de caducidad pausados en este dispositivo.');
        return;
      }

      const res = await requestExpiryNotificationPermission(inventory, {
        householdId,
        householdName,
      });
      setEnv(getNotificationEnvironment());
      if (res.granted) {
        const next = { ...prefs, enabled: true };
        saveExpiryNotificationPrefs(next);
        setPrefs(next);
        await refreshRemoteStatus();
        onNotify(
          res.remoteActive
            ? 'Push remoto 24/7 (VAPID) activado en este dispositivo.'
            : 'Avisos de caducidad activados en este dispositivo.'
        );
        await sendRemoteTestPush(inventory, { leadDays: next.leadDays });
      } else if (res.permission === 'denied') {
        onNotify(
          'El navegador tiene las notificaciones bloqueadas. Actívalas en los ajustes del sitio para Mi Casa.'
        );
      } else {
        onNotify('No se pudo activar el permiso de notificaciones en este navegador.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconnectRemotePush = async () => {
    setBusyAction('toggle');
    try {
      const res = await registerRemoteWebPush(prefs.leadDays, inventory, {
        householdId,
        householdName,
      });
      await refreshRemoteStatus();
      if (res.remoteActive) {
        onNotify('Este dispositivo ya está conectado al servidor Push remoto.');
      } else {
        onNotify('No se pudo conectar todavía el Push remoto. Comprueba las claves VAPID del servidor.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleChangeLeadDays = async (days: number) => {
    const next = { ...prefs, leadDays: days };
    saveExpiryNotificationPrefs(next);
    setPrefs(next);
    onNotify(`Te avisaremos cuando falten ${days} días o menos para la caducidad.`);
    if (next.enabled) {
      await syncInventoryToRemotePush(inventory, {
        force: true,
        leadDays: days,
        householdId,
        householdName,
      });
      await refreshRemoteStatus();
    }
  };

  const handleSendTest = async (delaySeconds: number) => {
    setBusyAction(delaySeconds > 0 ? 'test-delay' : 'test-now');
    try {
      if (delaySeconds > 0) {
        onNotify(`Aviso programado en ${delaySeconds} segundos. Puedes bloquear la pantalla para probarlo.`);
      }
      const res = await sendRemoteTestPush(inventory, {
        delaySeconds,
        leadDays: prefs.leadDays,
      });
      if (res.sent) {
        onNotify(
          res.mode === 'remote-vapid'
            ? 'Notificación Push remota (VAPID) enviada a tu dispositivo.'
            : 'Notificación de prueba enviada a tu dispositivo.'
        );
      } else {
        onNotify('Activa primero las notificaciones para poder enviar una prueba.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const isActive = prefs.enabled && env.permission === 'granted';
  const isRemoteReady = Boolean(remoteStatus?.configured && remoteStatus?.currentDeviceSubscribed);

  return (
    <SurfaceCard padding="lg" className="space-y-5">
      <SectionHeader
        icon={isActive ? <BellRing className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
        title="Avisos de caducidad en el móvil (PWA)"
        description="Cada producto nuevo guarda su fecha de compra y calcula automáticamente su caducidad media. Activa estos avisos para recibir notificaciones push en tu móvil cuando falten pocos días."
      />

      {env.needsInstallForIOS ? (
        <StatusBanner tone="warning">
          <p className="font-semibold">En iPhone o iPad necesitas instalar primero la app</p>
          <p className="mt-0.5">
            Pulsa <strong>Compartir → Añadir a pantalla de inicio</strong> en Safari y abre Mi Casa desde el icono de tu pantalla de inicio para activar las notificaciones push.
          </p>
        </StatusBanner>
      ) : !env.supported ? (
        <p className="rounded-xl bg-surface-subtle border border-line px-4 py-3 text-sm text-ink-secondary">
          Este navegador no admite notificaciones del sistema. Instálala en Chrome (Android) o en Safari añadiéndola a la pantalla de inicio (iOS 16.4+) para activarlas.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl bg-surface-subtle border border-line p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-navy">
                  {isActive ? 'Avisos activos en este dispositivo' : 'Avisos desactivados'}
                </p>
                <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
                  {expiringNow.length === 0
                    ? '0 productos próximos a caducar ahora mismo'
                    : expiringNow.length === 1
                      ? '1 producto próximo a caducar ahora mismo'
                      : `${expiringNow.length} productos próximos a caducar ahora mismo`}
                </p>
              </div>
              <Button
                variant={isActive ? 'secondary' : 'primary'}
                size="sm"
                disabled={busyAction === 'toggle'}
                onClick={handleToggleNotifications}
              >
                {isActive ? (
                  <>
                    <BellOff className="h-4 w-4" />
                    <span>{busyAction === 'toggle' ? 'Pausando...' : 'Pausar'}</span>
                  </>
                ) : (
                  <>
                    <Bell className="h-4 w-4" />
                    <span>{busyAction === 'toggle' ? 'Activando...' : 'Activar'}</span>
                  </>
                )}
              </Button>
            </div>

            <div>
              <FieldLabel>Avisarme con antelación</FieldLabel>
              <FieldSelect
                value={prefs.leadDays}
                onChange={(e) => handleChangeLeadDays(Number(e.target.value))}
              >
                <option value={2}>2 días antes</option>
                <option value={3}>3 días antes (recomendado)</option>
                <option value={5}>5 días antes</option>
                <option value={7}>7 días antes</option>
              </FieldSelect>
            </div>
          </div>

          {/* Web Push VAPID server connection status */}
          {remoteStatus && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
                isRemoteReady
                  ? 'bg-brand-soft border-brand-line text-brand-ink'
                  : remoteStatus.configured
                    ? 'bg-surface-subtle border-line text-ink-secondary'
                    : 'bg-warning-soft border-warning-line text-warning-ink'
              }`}
            >
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 shrink-0" />
                {isRemoteReady ? (
                  <span>
                    <strong>Push remoto (VAPID) conectado</strong> ·{' '}
                    {remoteStatus.devices.length === 1
                      ? '1 dispositivo suscrito'
                      : `${remoteStatus.devices.length} dispositivos suscritos`}
                  </span>
                ) : remoteStatus.configured ? (
                  <span>
                    Servidor Push remoto listo.{' '}
                    {isActive
                      ? 'Pulsa reconectar para enlazar este móvil al canal remoto.'
                      : 'Activa los avisos para enlazar este móvil.'}
                  </span>
                ) : (
                  <span>
                    <strong>Modo local activo</strong> · Añade las claves VAPID en los secretos del servidor para activar los avisos push remotos con la app cerrada.
                  </span>
                )}
              </div>

              {remoteStatus.configured && isActive && !isRemoteReady && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busyAction === 'toggle'}
                  onClick={handleReconnectRemotePush}
                >
                  Conectar Push remoto
                </Button>
              )}
            </div>
          )}

          {env.permission === 'denied' && (
            <p className="text-xs text-danger font-medium">
              Has bloqueado las notificaciones en el navegador. Para reactivarlas, entra en los permisos de este sitio en los ajustes del navegador.
            </p>
          )}

          {isActive && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-ink-muted">
                Al tocar la notificación en tu móvil se abrirá directamente Mi casa con los productos próximos a caducar.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="tonal"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => handleSendTest(0)}
                >
                  <BellRing className="h-4 w-4" />
                  <span>{busyAction === 'test-now' ? 'Enviando...' : 'Enviar aviso de prueba'}</span>
                </Button>
                {isRemoteReady && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => handleSendTest(5)}
                  >
                    <Smartphone className="h-4 w-4" />
                    <span>
                      {busyAction === 'test-delay'
                        ? 'Enviando en 5 s...'
                        : 'Probar en 5 s (pantalla bloqueada)'}
                    </span>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </SurfaceCard>
  );
}
