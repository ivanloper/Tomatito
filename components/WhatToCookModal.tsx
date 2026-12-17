'use client';

import React, { useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import {
  Apple,
  ArrowLeft,
  CalendarPlus,
  Camera,
  Check,
  ChefHat,
  Clock,
  Coffee,
  Cookie,
  ImagePlus,
  Leaf,
  Loader2,
  MessageCircle,
  Moon,
  Plus,
  RefreshCw,
  Salad,
  ShoppingCart,
  Sparkles,
  Trash2,
  Users,
  Utensils,
} from 'lucide-react';
import {
  COOKING_MEAL_INTENTS,
  CookingMealIntent,
  CookingModeRecipe,
  DAYS_OF_WEEK,
  DayOfWeek,
  Household,
  HouseholdMemory,
  InventoryItem,
  LOCATIONS,
  MealRecord,
  MealSlot,
  ShoppingItem,
  StorageLocation,
  TomatitoHandoffContext,
  UNITS,
  UnitType,
  WhatToCookAnalysisResult,
  WhatToCookDetectedItem,
  WhatToCookRecipe,
  getCurrentWeekMondayISO,
  getTodayISO,
  getRecipeImagePath,
} from '@/lib/types';
import { authorizedFetch } from '@/lib/authorized-fetch';
import {
  CompressedImageResult,
  MAX_VISION_PHOTOS_PER_SESSION,
  compressMultipleImagesForVision,
} from '@/lib/image-compress';
import {
  InventoryInput,
  addMultipleInventoryItems,
  saveHouseholdMemory,
  saveWeeklyPlanEntries,
  upsertShoppingItems,
} from '@/lib/household-service';
import {
  SUGGESTED_STAPLE_OPTIONS,
  normalizeSpanishText,
} from '@/lib/nutrition-engine';
import { estimateShelfLife } from '@/lib/shelf-life';
import { TomatitoAvatar } from './TomatitoAvatar';
import {
  Button,
  FieldInput,
  FieldSelect,
  ModalShell,
  SkeletonCard,
  StatusBanner,
} from './ui/primitives';

interface WhatToCookModalProps {
  open: boolean;
  defaultIntent?: CookingMealIntent | null;
  household: Household;
  uid: string;
  memory: HouseholdMemory | null;
  inventory: InventoryItem[];
  meals: MealRecord[];
  shoppingList: ShoppingItem[];
  onClose: () => void;
  onStartCooking: (recipe: CookingModeRecipe) => void;
  onHandoffToTomatito: (prompt: string, context: TomatitoHandoffContext) => void;
  onNotify: (msg: string) => void;
}

interface EditableDetectedDraft {
  id: string;
  selected: boolean;
  name: string;
  category: WhatToCookDetectedItem['category'];
  quantity: number;
  unit: UnitType;
  location: StorageLocation;
  status: WhatToCookDetectedItem['status'];
  visualDescription: string;
  observations: string;
  alreadyInInventory: boolean;
}

const INTENT_ICONS: Record<
  CookingMealIntent,
  React.ComponentType<{ className?: string }>
> = {
  desayuno: Coffee,
  comida: Utensils,
  cena: Moon,
  postre: Apple,
  merienda: Cookie,
  aperitivo: Salad,
  sorprendeme: Sparkles,
};

function getTodayDayOfWeek(): DayOfWeek {
  const dayIndex = new Date().getDay();
  const map: DayOfWeek[] = [
    'domingo',
    'lunes',
    'martes',
    'miercoles',
    'jueves',
    'viernes',
    'sabado',
  ];
  return map[dayIndex] || 'lunes';
}

function mapIntentToMealSlot(intent: CookingMealIntent): MealSlot {
  if (intent === 'desayuno') return 'desayuno';
  if (intent === 'cena') return 'cena';
  return 'comida';
}

export function WhatToCookModal(props: WhatToCookModalProps) {
  if (!props.open) return null;
  return <WhatToCookModalInner key={props.defaultIntent ?? 'default'} {...props} />;
}

function WhatToCookModalInner({
  open,
  defaultIntent = null,
  household,
  uid,
  memory,
  inventory,
  meals,
  shoppingList,
  onClose,
  onStartCooking,
  onHandoffToTomatito,
  onNotify,
}: WhatToCookModalProps) {
  const [step, setStep] = useState<'intent' | 'photos' | 'results'>(() =>
    defaultIntent ? 'photos' : 'intent'
  );
  const [selectedIntent, setSelectedIntent] = useState<CookingMealIntent>(
    () => defaultIntent || 'comida'
  );
  const [photos, setPhotos] = useState<CompressedImageResult[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [result, setResult] = useState<WhatToCookAnalysisResult | null>(null);
  const [allShownDishNames, setAllShownDishNames] = useState<string[]>([]);
  const [clarificationText, setClarificationText] = useState('');

  // Staples toggle (synced optionally with HouseholdMemory)
  const [showStaplesEditor, setShowStaplesEditor] = useState(false);
  const [activeStaples, setActiveStaples] = useState<string[]>(
    () => memory?.stapleIngredients || []
  );

  // Save detected items to Mi casa (confirmation-only)
  const [showSaveInventory, setShowSaveInventory] = useState(false);
  const [inventoryDrafts, setInventoryDrafts] = useState<EditableDetectedDraft[]>([]);
  const [savingInventory, setSavingInventory] = useState(false);
  const [inventorySavedDone, setInventorySavedDone] = useState(false);

  // Per-recipe save-to-menu day selector
  const [menuPickerDish, setMenuPickerDish] = useState<string | null>(null);
  const [selectedMenuDay, setSelectedMenuDay] = useState<DayOfWeek>(() => getTodayDayOfWeek());
  const [savingMenuDish, setSavingMenuDish] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const existingInventoryNorms = useMemo(
    () =>
      new Set(
        inventory
          .filter((i) => i.group === 'alimentacion' && i.quantity > 0)
          .map((i) => normalizeSpanishText(i.name))
      ),
    [inventory]
  );

  const handleSelectIntent = (intent: CookingMealIntent) => {
    setSelectedIntent(intent);
    setErrorMsg('');
    setStep('photos');
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = MAX_VISION_PHOTOS_PER_SESSION - photos.length;
    if (remaining <= 0) {
      setErrorMsg(`Puedes subir hasta ${MAX_VISION_PHOTOS_PER_SESSION} fotografías a la vez.`);
      return;
    }

    setErrorMsg('');
    setCompressing(true);
    try {
      const filesArr = Array.from(fileList).slice(0, remaining);
      const compressed = await compressMultipleImagesForVision(filesArr, remaining);
      if (compressed.length === 0) {
        setErrorMsg('No se ha podido leer ninguna fotografía válida.');
        return;
      }
      setPhotos((prev) => [...prev, ...compressed].slice(0, MAX_VISION_PHOTOS_PER_SESSION));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron preparar las fotografías.'
      );
    } finally {
      setCompressing(false);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = (idx: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleToggleStaple = async (stapleName: string) => {
    const exists = activeStaples.some(
      (s) => normalizeSpanishText(s) === normalizeSpanishText(stapleName)
    );
    const next = exists
      ? activeStaples.filter(
          (s) => normalizeSpanishText(s) !== normalizeSpanishText(stapleName)
        )
      : [...activeStaples, stapleName];
    setActiveStaples(next);
    try {
      await saveHouseholdMemory(household, uid, memory, { stapleIngredients: next });
    } catch {
      // Keep local selection even if offline
    }
  };

  const buildInventoryDrafts = (items: WhatToCookDetectedItem[]): EditableDetectedDraft[] => {
    return items
      .filter((it) => it.status !== 'no_identificado')
      .map((it) => {
        const norm = normalizeSpanishText(it.name);
        const alreadyInInventory = Array.from(existingInventoryNorms).some(
          (e) => e && (e === norm || e.includes(norm) || norm.includes(e))
        );
        return {
          id: it.id,
          selected: !alreadyInInventory && it.status === 'identificado_claro',
          name: it.name,
          category: it.category,
          quantity: it.estimatedQuantity ?? 1,
          unit: it.unit,
          location: it.location,
          status: it.status,
          visualDescription: it.visualDescription,
          observations: it.observations,
          alreadyInInventory,
        };
      });
  };

  const handleAnalyzePhotos = async (extraClarification = '') => {
    if (photos.length === 0) {
      setErrorMsg('Haz o elige al menos una fotografía para que Tomatito pueda ver tus alimentos.');
      return;
    }

    setErrorMsg('');
    setAnalyzing(true);
    setStep('results');

    try {
      const res = await authorizedFetch('/api/ai/what-to-cook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mealIntent: selectedIntent,
          images: photos.map((p) => ({ base64: p.base64, mediaType: p.mediaType })),
          household,
          memory,
          inventory,
          meals,
          confirmedStaples: activeStaples,
          userClarification: extraClarification,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'No se pudieron analizar las fotografías ahora mismo.');
        setStep('photos');
        return;
      }

      const typed = data as WhatToCookAnalysisResult;
      setResult(typed);
      setAllShownDishNames(typed.recipes.map((r) => r.dishName));
      setInventoryDrafts(buildInventoryDrafts(typed.detectedItems));
      setInventorySavedDone(false);
    } catch {
      setErrorMsg('No se pudo conectar con Tomatito. Comprueba tu conexión e inténtalo de nuevo.');
      setStep('photos');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleLoadMoreIdeas = async () => {
    if (!result || loadingMore) return;
    setLoadingMore(true);
    setErrorMsg('');

    try {
      const preDetectedItems = result.detectedItems
        .filter((d) => d.status !== 'no_identificado')
        .map((d) => d.name);

      const res = await authorizedFetch('/api/ai/what-to-cook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mealIntent: selectedIntent,
          images: [],
          preDetectedItems:
            preDetectedItems.length > 0 ? preDetectedItems : ['alimentos de la fotografía'],
          excludeDishNames: allShownDishNames,
          household,
          memory,
          inventory,
          meals,
          confirmedStaples: activeStaples,
          userClarification: clarificationText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'No se pudieron generar más ideas en este momento.');
        return;
      }

      const newRecipes = Array.isArray(data.recipes) ? (data.recipes as WhatToCookRecipe[]) : [];
      if (newRecipes.length === 0) {
        onNotify('Ya hemos probado muchas combinaciones con estos ingredientes.');
        return;
      }

      setResult((prev) =>
        prev
          ? {
              ...prev,
              recipes: [...prev.recipes, ...newRecipes],
            }
          : prev
      );
      setAllShownDishNames((prev) => [...prev, ...newRecipes.map((r) => r.dishName)]);
    } catch {
      setErrorMsg('Error de conexión al pedir más ideas.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSaveSelectedToInventory = async () => {
    const chosen = inventoryDrafts.filter((d) => d.selected && d.name.trim());
    if (chosen.length === 0) return;

    setSavingInventory(true);
    try {
      const today = getTodayISO();
      const inputs: InventoryInput[] = chosen.map((item) => {
        const est = estimateShelfLife(item.name, item.category, item.location, today);
        return {
          name: item.name.trim(),
          category: item.category,
          group: 'alimentacion',
          quantity: Math.max(0.1, Number(item.quantity) || 1),
          unit: item.unit,
          location: item.location,
          minQuantity: 1,
          purchaseDate: today,
          expiryDate: est.expiryDate,
          expiryType: est.expiryType,
          expiryEstimated: est.days !== null,
          notes: item.observations || 'Detectado en ¿Qué puedo cocinar?',
        };
      });
      await addMultipleInventoryItems(household, uid, inputs);
      setInventorySavedDone(true);
      setShowSaveInventory(false);
      onNotify(
        inputs.length === 1
          ? `«${inputs[0].name}» guardado en Mi casa.`
          : `${inputs.length} alimentos guardados en Mi casa.`
      );
    } catch {
      onNotify('No se pudieron guardar los alimentos en Mi casa. Inténtalo de nuevo.');
    } finally {
      setSavingInventory(false);
    }
  };

  const handleAddMissingToShopping = async (recipe: WhatToCookRecipe) => {
    if (recipe.missingIngredients.length === 0) return;
    try {
      const { added, updated } = await upsertShoppingItems(
        household,
        uid,
        shoppingList,
        recipe.missingIngredients.map((m) => ({
          name: m.name,
          category: m.shoppingCategory,
          quantity: m.quantity || 1,
          unit: m.unit || 'unidades',
          source: 'receta',
          notes: `Para ${recipe.dishName}`,
        }))
      );
      onNotify(
        `Lista de compra actualizada (${added} añadidos, ${updated} agrupados) para «${recipe.dishName}».`
      );
    } catch {
      onNotify('No se pudieron añadir los ingredientes a tu lista de la compra. Inténtalo de nuevo.');
    }
  };

  const handleSaveRecipeToMenu = async (recipe: WhatToCookRecipe, day: DayOfWeek) => {
    setSavingMenuDish(recipe.dishName);
    try {
      await saveWeeklyPlanEntries(household, uid, [
        {
          weekStart: getCurrentWeekMondayISO(),
          dayOfWeek: day,
          slot: mapIntentToMealSlot(selectedIntent),
          dishName: recipe.dishName,
          prepTime: recipe.prepTime,
          servings: recipe.servings,
          ingredients: recipe.ingredientsNeeded,
          missingIngredients: recipe.missingIngredients.map((m) => m.name),
          steps: recipe.steps,
          imageCategory: recipe.imageCategory,
          status: 'aceptado',
        },
      ]);
      setMenuPickerDish(null);
      const dayLabel = DAYS_OF_WEEK.find((d) => d.id === day)?.label || day;
      onNotify(`«${recipe.dishName}» guardado en tu menú del ${dayLabel}.`);
    } catch {
      onNotify('No se pudo guardar el plato en tu menú semanal. Inténtalo de nuevo.');
    } finally {
      setSavingMenuDish(null);
    }
  };

  const handleLaunchCookingMode = (recipe: WhatToCookRecipe) => {
    onClose();
    onStartCooking({
      dishName: recipe.dishName,
      prepTime: recipe.prepTime,
      servings: recipe.servings,
      difficulty: recipe.difficulty,
      summary: recipe.summary,
      nutritionNote: recipe.nutritionNote,
      ingredients: recipe.ingredientsNeeded,
      steps: recipe.steps,
      imageCategory: recipe.imageCategory,
      mealSlot: mapIntentToMealSlot(selectedIntent),
      deductionHints: [...recipe.fromInventory, ...recipe.fromPhotos].map((name) => ({ name })),
    });
  };

  const handleTalkToTomatito = (focusedDishName?: string) => {
    if (!result) return;
    const context: TomatitoHandoffContext = {
      source: 'what_to_cook',
      mealIntent: selectedIntent,
      detectedIngredients: result.detectedItems.map((i) => i.name),
      proposedRecipes: result.recipes.map((r) => ({
        dishName: r.dishName,
        prepTime: r.prepTime,
        missingIngredients: r.missingIngredients.map((m) => m.name),
      })),
      focusedDishName,
    };
    const prompt = focusedDishName
      ? `Háblame un poco más sobre «${focusedDishName}» o dime si puedo adaptarla con lo que tengo en casa.`
      : `Con los alimentos que acabamos de ver en mis fotos, ¿qué otra recomendación o truco me das?`;

    onClose();
    onHandoffToTomatito(prompt, context);
  };

  const intentMeta = COOKING_MEAL_INTENTS.find((i) => i.id === selectedIntent);
  const selectedInventoryCount = inventoryDrafts.filter((d) => d.selected).length;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="¿Qué puedo cocinar?"
      subtitle="Enséñame qué alimentos tienes y te doy ideas para preparar"
      leading={<TomatitoAvatar size={44} className="shrink-0" />}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5">
        {errorMsg && <StatusBanner tone="danger">{errorMsg}</StatusBanner>}

        {/* =============================================================== */}
        {/* STEP 1: MEAL INTENT SELECTION                                   */}
        {/* =============================================================== */}
        {step === 'intent' && (
          <div className="space-y-4">
            <div>
              <h3 className="font-display text-lg sm:text-xl font-extrabold text-navy">
                ¿Qué te apetece preparar?
              </h3>
              <p className="mt-1 text-sm text-ink-secondary">
                Elige una opción y después enséñame tus alimentos con una o varias fotos.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {COOKING_MEAL_INTENTS.map((item) => {
                const Icon = INTENT_ICONS[item.id];
                const isSurprise = item.id === 'sorprendeme';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectIntent(item.id)}
                    className={`group flex flex-col items-start justify-between rounded-2xl border p-4 text-left transition-[background-color,border-color,transform] duration-150 min-h-[108px] cursor-pointer active:scale-[0.97] ${
                      isSurprise
                        ? 'col-span-2 sm:col-span-3 border-cream-line bg-cream hover:border-brand'
                        : 'border-line bg-surface hover:border-brand hover:bg-brand-soft/35'
                    }`}
                  >
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl transition-transform duration-150 group-hover:scale-105 ${
                        isSurprise
                          ? 'bg-navy text-white'
                          : 'bg-brand-soft text-brand'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="mt-3">
                      <p className="font-display text-base font-extrabold text-navy leading-tight">
                        {item.label}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-secondary leading-snug">
                        {item.hint}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* STEP 2: MULTI-PHOTO CAPTURE (1 TO 5 PHOTOS)                     */}
        {/* =============================================================== */}
        {step === 'photos' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-subtle border border-line px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-muted">Momento elegido</p>
                <p className="font-display text-base font-bold text-brand-ink truncate">
                  {intentMeta?.label} · {intentMeta?.hint}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setStep('intent')}>
                <ArrowLeft className="h-4 w-4" />
                <span>Cambiar</span>
              </Button>
            </div>

            {/* Hidden Native Camera & Gallery Inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleAddFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => handleAddFiles(e.target.files)}
              className="hidden"
            />

            {/* Primary Capture Card */}
            <div className="rounded-3xl border-2 border-dashed border-brand-line bg-cream/70 p-5 sm:p-6 text-center space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white">
                <Camera className="h-7 w-7" />
              </div>

              <div className="space-y-1">
                <h3 className="font-display text-lg font-extrabold text-navy">
                  Enséñame qué alimentos tienes
                </h3>
                <p className="text-sm text-ink-secondary leading-relaxed max-w-md mx-auto">
                  Puedes fotografiar la nevera, la despensa, verduras sobre la mesa o un solo ingrediente. Hasta {MAX_VISION_PHOTOS_PER_SESSION} fotos seguidas.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  disabled={compressing || photos.length >= MAX_VISION_PHOTOS_PER_SESSION}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  {compressing ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Camera className="h-5 w-5" />
                  )}
                  <span>{photos.length > 0 ? 'Hacer otra foto' : 'Hacer foto'}</span>
                </Button>

                <Button
                  variant="secondary"
                  size="lg"
                  fullWidth
                  disabled={compressing || photos.length >= MAX_VISION_PHOTOS_PER_SESSION}
                  onClick={() => galleryInputRef.current?.click()}
                >
                  <ImagePlus className="h-5 w-5 text-brand" />
                  <span>Elegir de galería</span>
                </Button>
              </div>

              <p className="text-xs text-ink-muted">
                Privacidad: tus fotografías solo se usan para identificar ingredientes en este momento y no se guardan.
              </p>
            </div>

            {/* Preview Strip of Captured Photos */}
            {photos.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-ink tabular-nums">
                    Fotografías preparadas ({photos.length} de {MAX_VISION_PHOTOS_PER_SESSION})
                  </p>
                  {photos.length < MAX_VISION_PHOTOS_PER_SESSION && (
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Añadir otra foto</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                  {photos.map((photo, idx) => (
                    <div
                      key={idx}
                      className="relative aspect-square rounded-xl overflow-hidden border border-line bg-surface-muted"
                    >
                      {/* Local compressed preview data URL */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.previewUrl}
                        alt={`Foto ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(idx)}
                        aria-label={`Quitar foto ${idx + 1}`}
                        className="absolute top-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-lg bg-ink/80 text-white hover:bg-danger transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Optional Household Staples Selector */}
            <div className="rounded-2xl border border-line bg-surface-subtle p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-ink">Básicos habituales en tu cocina</p>
                  <p className="text-xs text-ink-muted">
                    {activeStaples.length > 0
                      ? activeStaples.join(', ')
                      : 'Si no los marcas, te avisaremos para que compruebes si tienes aceite, sal o ajo.'}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowStaplesEditor((v) => !v)}
                >
                  {showStaplesEditor ? 'Listo' : 'Configurar'}
                </Button>
              </div>

              {showStaplesEditor && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {SUGGESTED_STAPLE_OPTIONS.map((staple) => {
                    const selected = activeStaples.some(
                      (s) => normalizeSpanishText(s) === normalizeSpanishText(staple)
                    );
                    return (
                      <button
                        key={staple}
                        type="button"
                        onClick={() => handleToggleStaple(staple)}
                        aria-pressed={selected}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                          selected
                            ? 'border-brand bg-brand-soft text-brand-ink'
                            : 'border-line-strong bg-surface text-ink-secondary hover:bg-surface-muted'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5 text-brand" />}
                        <span>{staple}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Analyze CTA */}
            <div className="pt-2">
              <Button
                variant="primary"
                size="lg"
                fullWidth
                disabled={photos.length === 0 || compressing}
                onClick={() => handleAnalyzePhotos()}
              >
                <ChefHat className="h-5 w-5" />
                <span>Analizar fotos y ver ideas</span>
              </Button>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* STEP 3: ANALYSIS RESULTS + HEALTHY RECIPES                      */}
        {/* =============================================================== */}
        {step === 'results' && (
          <div className="space-y-5">
            {analyzing ? (
              <div className="space-y-4 py-2">
                <div className="flex items-center gap-3 rounded-2xl bg-brand-soft border border-brand-line p-4">
                  <Loader2 className="h-6 w-6 animate-spin text-brand shrink-0" />
                  <div>
                    <p className="font-display text-base font-bold text-ink">
                      Tomatito está mirando tus fotos...
                    </p>
                    <p className="text-xs sm:text-sm text-brand-ink">
                      Identificando alimentos y preparando ideas saludables para «{intentMeta?.label}».
                    </p>
                  </div>
                </div>
                <SkeletonCard rows={3} />
                <SkeletonCard rows={3} />
              </div>
            ) : result ? (
              <>
                {/* Top Navigation / New Search */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-brand-ink">
                    Ideas para: {intentMeta?.label}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setStep('photos')}>
                      <Camera className="h-4 w-4" />
                      <span>Cambiar fotos</span>
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setStep('intent')}>
                      <span>Otro momento</span>
                    </Button>
                  </div>
                </div>

                {/* Detected Ingredients & Confirmation Question */}
                <div className="rounded-2xl border border-line bg-surface-subtle p-4 space-y-3">
                  <div className="space-y-1">
                    <p className="font-display text-base font-bold text-ink">
                      Lo que hemos visto en tus fotos
                    </p>
                    {result.sceneSummary && (
                      <p className="text-sm text-ink-secondary leading-relaxed">
                        {result.sceneSummary}
                      </p>
                    )}
                  </div>

                  {result.detectedItems.length > 0 && (
                    <ul className="space-y-1.5 text-sm">
                      {result.detectedItems.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2 border-b border-line-subtle pb-1.5 last:border-b-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-ink">{item.name}</span>
                            {item.estimatedQuantity !== null && (
                              <span className="text-ink-secondary tabular-nums">
                                {' '}
                                · aprox. {item.estimatedQuantity} {item.unit}
                              </span>
                            )}
                            {item.observations && (
                              <p className="text-xs text-ink-muted">{item.observations}</p>
                            )}
                          </div>
                          <span
                            className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                              item.status === 'identificado_claro'
                                ? 'text-success'
                                : item.status === 'probable'
                                  ? 'text-warning-ink'
                                  : 'text-ink-muted'
                            }`}
                          >
                            {item.status === 'identificado_claro'
                              ? 'Claro'
                              : item.status === 'probable'
                                ? 'Por confirmar'
                                : 'No seguro'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* Honest Confirmation Question when Vision has Doubts */}
                  {result.confirmationQuestion && (
                    <div className="rounded-xl bg-warning-soft border border-warning-line p-3.5 space-y-2.5">
                      <p className="text-sm font-semibold text-warning-ink">
                        {result.confirmationQuestion}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <FieldInput
                          type="text"
                          value={clarificationText}
                          onChange={(e) => setClarificationText(e.target.value)}
                          placeholder="Ej: Sí, y además tengo 2 huevos / No, son pepinos"
                          className="bg-surface min-h-[44px]"
                        />
                        <Button
                          variant="tonal"
                          size="sm"
                          disabled={!clarificationText.trim()}
                          onClick={() => handleAnalyzePhotos(clarificationText)}
                          className="shrink-0"
                        >
                          Confirmar y actualizar
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Confirmation-Only Inventory Connection */}
                  {inventoryDrafts.length > 0 && !inventorySavedDone && (
                    <div className="pt-2 border-t border-line-subtle space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-navy">
                          ¿Quieres guardar estos alimentos en Mi casa?
                        </p>
                        <Button
                          variant="tonal"
                          size="sm"
                          onClick={() => setShowSaveInventory((v) => !v)}
                        >
                          {showSaveInventory ? 'Ocultar lista' : 'Revisar y guardar'}
                        </Button>
                      </div>

                      {showSaveInventory && (
                        <div className="space-y-3 rounded-xl bg-surface border border-line p-3.5">
                          <p className="text-xs text-ink-secondary">
                            Solo guardaremos los que dejes marcados. Puedes cambiar nombre, cantidad o ubicación.
                          </p>
                          <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                            {inventoryDrafts.map((draft) => (
                              <div
                                key={draft.id}
                                className="rounded-xl border border-line-subtle bg-surface-subtle p-3 space-y-2"
                              >
                                <div className="flex items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={draft.selected}
                                    onChange={(e) =>
                                      setInventoryDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === draft.id
                                            ? { ...d, selected: e.target.checked }
                                            : d
                                        )
                                      )
                                    }
                                    className="h-5 w-5 accent-brand rounded cursor-pointer"
                                  />
                                  <FieldInput
                                    type="text"
                                    value={draft.name}
                                    onChange={(e) =>
                                      setInventoryDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === draft.id ? { ...d, name: e.target.value } : d
                                        )
                                      )
                                    }
                                    className="min-h-[44px] bg-surface font-semibold"
                                  />
                                </div>
                                {draft.alreadyInInventory && (
                                  <p className="text-xs font-medium text-warning-ink pl-7">
                                    Ya tienes un alimento parecido en Mi casa (desmarcado para evitar duplicados).
                                  </p>
                                )}
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pl-7">
                                  <FieldInput
                                    type="number"
                                    inputMode="decimal"
                                    min={0.1}
                                    step="any"
                                    value={draft.quantity}
                                    onChange={(e) =>
                                      setInventoryDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === draft.id
                                            ? { ...d, quantity: Number(e.target.value) }
                                            : d
                                        )
                                      )
                                    }
                                    className="min-h-[44px] bg-surface tabular-nums"
                                  />
                                  <FieldSelect
                                    value={draft.unit}
                                    onChange={(e) =>
                                      setInventoryDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === draft.id
                                            ? { ...d, unit: e.target.value as UnitType }
                                            : d
                                        )
                                      )
                                    }
                                    className="min-h-[44px] bg-surface"
                                  >
                                    {UNITS.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </FieldSelect>
                                  <FieldSelect
                                    value={draft.location}
                                    onChange={(e) =>
                                      setInventoryDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === draft.id
                                            ? {
                                                ...d,
                                                location: e.target.value as StorageLocation,
                                              }
                                            : d
                                        )
                                      )
                                    }
                                    className="min-h-[44px] bg-surface"
                                  >
                                    {LOCATIONS.map((loc) => (
                                      <option key={loc.id} value={loc.id}>
                                        {loc.label}
                                      </option>
                                    ))}
                                  </FieldSelect>
                                </div>
                              </div>
                            ))}
                          </div>
                          <Button
                            variant="primary"
                            fullWidth
                            disabled={savingInventory || selectedInventoryCount === 0}
                            onClick={handleSaveSelectedToInventory}
                          >
                            {savingInventory
                              ? 'Guardando en Mi casa...'
                              : `Guardar ${selectedInventoryCount} en Mi casa`}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {inventorySavedDone && (
                    <p className="text-xs font-semibold text-success pt-1">
                      Alimentos guardados correctamente en Mi casa.
                    </p>
                  )}
                </div>

                {/* Recipe Proposals */}
                {result.recipes.length === 0 ? (
                  <StatusBanner tone="warning">
                    No hemos encontrado recetas seguras con esas fotografías y tus alergias actuales. Prueba a hacer otra foto con más luz o a cambiar de momento.
                  </StatusBanner>
                ) : (
                  <div className="space-y-4">
                    {result.recipes.map((recipe, idx) => {
                      const haveCount = recipe.fromPhotos.length + recipe.fromInventory.length;
                      const totalCount = haveCount + recipe.missingIngredients.length;
                      const matchPct =
                        totalCount > 0 ? Math.round((haveCount / totalCount) * 100) : 100;

                      return (
                      <article
                        key={`${recipe.dishName}-${idx}`}
                        className="rounded-[26px] border border-line bg-surface overflow-hidden shadow-[0_2px_10px_rgba(11,47,80,0.05)]"
                      >
                        {/* Edge-to-Edge Recipe Photo */}
                        <div className="relative aspect-[16/10] w-full bg-cream">
                          <Image
                            src={getRecipeImagePath(
                              recipe.imageCategory,
                              recipe.dishName,
                              selectedIntent
                            )}
                            alt={recipe.dishName}
                            fill
                            sizes="(max-width: 768px) 100vw, 640px"
                            referrerPolicy="no-referrer"
                            className="object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-navy/35 via-transparent to-transparent" />
                        </div>

                        {/* Overlapping Rounded White Content Sheet (Figma Screen 2) */}
                        <div className="relative z-10 -mt-5 rounded-t-[26px] bg-surface p-4 sm:p-5 space-y-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="font-display text-xl sm:text-2xl font-extrabold text-navy leading-tight break-words">
                                {recipe.dishName}
                              </h3>
                              {recipe.labels.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {recipe.labels.slice(0, 3).map((lbl) => (
                                    <span
                                      key={lbl}
                                      className="rounded-md bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-ink-secondary"
                                    >
                                      {lbl}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 rounded-full bg-brand-soft px-3 py-1 text-xs font-extrabold text-brand-ink tabular-nums">
                              {matchPct}% casa
                            </span>
                          </div>

                          <p className="text-sm sm:text-[15px] text-ink-secondary leading-relaxed">
                            {recipe.summary}
                          </p>

                          {/* 3-Column Metric Strip */}
                          <div className="grid grid-cols-3 gap-2">
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-2.5 text-center">
                              <Clock className="h-4 w-4 text-brand mx-auto" />
                              <p className="mt-1 text-[11px] text-ink-muted">Tiempo</p>
                              <p className="text-xs sm:text-sm font-extrabold text-navy tabular-nums">
                                {recipe.prepTime}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-2.5 text-center">
                              <Users className="h-4 w-4 text-warning mx-auto" />
                              <p className="mt-1 text-[11px] text-ink-muted">Raciones</p>
                              <p className="text-xs sm:text-sm font-extrabold text-navy tabular-nums">
                                {recipe.servings} pers.
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-2.5 text-center">
                              <ChefHat className="h-4 w-4 text-navy mx-auto" />
                              <p className="mt-1 text-[11px] text-ink-muted">Dificultad</p>
                              <p className="text-xs sm:text-sm font-extrabold text-navy">
                                {recipe.difficulty}
                              </p>
                            </div>
                          </div>

                          {/* Brief Healthy Nutrition Explanation */}
                          {recipe.nutritionNote && (
                            <div className="flex items-start gap-2.5 rounded-2xl bg-cream border border-cream-line px-3.5 py-2.5 text-xs sm:text-sm text-navy">
                              <Leaf className="h-4 w-4 shrink-0 mt-0.5 text-brand" />
                              <p className="leading-relaxed">{recipe.nutritionNote}</p>
                            </div>
                          )}

                          {/* Ingredient Breakdown */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                            <div className="rounded-xl bg-surface-subtle border border-line-subtle p-3 space-y-1.5">
                              <p className="font-bold text-success">Lo que ya tienes</p>
                              {recipe.fromPhotos.length > 0 && (
                                <p className="text-ink-secondary">
                                  <strong className="text-ink">En las fotos:</strong>{' '}
                                  {recipe.fromPhotos.join(', ')}
                                </p>
                              )}
                              {recipe.fromInventory.length > 0 && (
                                <p className="text-ink-secondary">
                                  <strong className="text-ink">En Mi casa:</strong>{' '}
                                  {recipe.fromInventory.join(', ')}
                                </p>
                              )}
                              {recipe.unconfirmedStaples.length > 0 && (
                                <p className="text-warning-ink">
                                  <strong>Pendiente de comprobar:</strong>{' '}
                                  {recipe.unconfirmedStaples.join(', ')}
                                </p>
                              )}
                            </div>

                            <div className="rounded-xl bg-surface-subtle border border-line-subtle p-3 space-y-1.5">
                              <p className="font-bold text-ink">Te falta comprar</p>
                              {recipe.missingIngredients.length === 0 ? (
                                <p className="font-medium text-success">
                                  ¡Nada! Puedes prepararlo con lo que tienes.
                                </p>
                              ) : (
                                <ul className="space-y-0.5 text-ink-secondary">
                                  {recipe.missingIngredients.map((m, mIdx) => (
                                    <li key={mIdx}>
                                      · {m.name} ({m.quantity} {m.unit})
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>

                          {/* Optional Menu Day Picker */}
                          {menuPickerDish === recipe.dishName && (
                            <div className="rounded-xl border border-brand-line bg-brand-soft/60 p-3 flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                                <span className="text-xs font-semibold text-brand-ink whitespace-nowrap">
                                  ¿Para qué día?
                                </span>
                                <FieldSelect
                                  value={selectedMenuDay}
                                  onChange={(e) =>
                                    setSelectedMenuDay(e.target.value as DayOfWeek)
                                  }
                                  className="min-h-[44px] bg-surface font-semibold"
                                >
                                  {DAYS_OF_WEEK.map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.label}
                                    </option>
                                  ))}
                                </FieldSelect>
                              </div>
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={savingMenuDish === recipe.dishName}
                                  onClick={() =>
                                    handleSaveRecipeToMenu(recipe, selectedMenuDay)
                                  }
                                >
                                  Guardar
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setMenuPickerDish(null)}
                                >
                                  Cancelar
                                </Button>
                              </div>
                            </div>
                          )}

                          {/* 4 Action Buttons per Recipe */}
                          <div className="pt-2 border-t border-line-subtle grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <Button
                              variant="primary"
                              size="md"
                              fullWidth
                              onClick={() => handleLaunchCookingMode(recipe)}
                            >
                              <ChefHat className="h-4 w-4 shrink-0" />
                              <span>Vamos a cocinar</span>
                            </Button>

                            {recipe.missingIngredients.length > 0 ? (
                              <Button
                                variant="tonal"
                                size="md"
                                fullWidth
                                onClick={() => handleAddMissingToShopping(recipe)}
                              >
                                <ShoppingCart className="h-4 w-4 shrink-0" />
                                <span>Añadir lo que falta</span>
                              </Button>
                            ) : (
                              <Button
                                variant="tonal"
                                size="md"
                                fullWidth
                                onClick={() => setMenuPickerDish(recipe.dishName)}
                              >
                                <CalendarPlus className="h-4 w-4 shrink-0" />
                                <span>Guardar en mi menú</span>
                              </Button>
                            )}

                            {recipe.missingIngredients.length > 0 && (
                              <Button
                                variant="secondary"
                                size="md"
                                fullWidth
                                onClick={() => setMenuPickerDish(recipe.dishName)}
                              >
                                <CalendarPlus className="h-4 w-4 shrink-0 text-brand" />
                                <span>Guardar en mi menú</span>
                              </Button>
                            )}

                            <Button
                              variant="secondary"
                              size="md"
                              fullWidth
                              onClick={() => handleTalkToTomatito(recipe.dishName)}
                              className={
                                recipe.missingIngredients.length === 0 ? 'sm:col-span-2' : ''
                              }
                            >
                              <MessageCircle className="h-4 w-4 shrink-0 text-brand" />
                              <span>Hablar con Tomatito</span>
                            </Button>
                          </div>
                        </div>
                      </article>
                      );
                    })}
                  </div>
                )}

                {/* Bottom Actions: Ver más ideas + Hablar con Tomatito */}
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <Button
                    variant="tonal"
                    size="lg"
                    fullWidth
                    disabled={loadingMore}
                    onClick={handleLoadMoreIdeas}
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Buscando más ideas...</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-5 w-5" />
                        <span>Ver más ideas</span>
                      </>
                    )}
                  </Button>

                  <Button
                    variant="secondary"
                    size="lg"
                    fullWidth
                    onClick={() => handleTalkToTomatito()}
                  >
                    <MessageCircle className="h-5 w-5 text-brand" />
                    <span>Preguntar a Tomatito</span>
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
