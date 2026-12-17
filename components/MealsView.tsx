'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import {
  ChefHat,
  CalendarDays,
  History,
  Clock,
  Users,
  CheckCircle2,
  ShoppingCart,
  Loader2,
  Plus,
  Trash2,
  Search,
  ChevronDown,
  ChevronUp,
  Check,
  RefreshCw,
  Camera,
  Leaf,
  Play,
} from 'lucide-react';
import {
  BudgetLevel,
  CookingMealIntent,
  CookingModeRecipe,
  DAYS_OF_WEEK,
  DayOfWeek,
  Household,
  HouseholdMemory,
  ImageCategory,
  InventoryItem,
  MealRecord,
  MealSlot,
  RecipeSuggestion,
  ShoppingItem,
  WeeklyMealPlan,
  formatSpanishDate,
  getCurrentWeekMondayISO,
  getRecipeImagePath,
  getTodayISO,
} from '@/lib/types';
import {
  deleteMealRecord,
  deleteWeeklyPlanEntry,
  recordCookedMealAndDeduct,
  saveWeeklyPlanEntries,
  updateWeeklyPlanEntry,
  upsertShoppingItems,
} from '@/lib/household-service';
import { authorizedFetch } from '@/lib/authorized-fetch';
import { groupMenuMissingIngredients } from '@/lib/nutrition-engine';
import { TomatitoAvatar } from './TomatitoAvatar';
import {
  Button,
  EmptyState,
  FieldInput,
  FieldLabel,
  FieldSelect,
  ModalShell,
  PageHeader,
  QuantityStepper,
  SegmentedControl,
  SkeletonCard,
  StatusBanner,
  SurfaceCard,
} from './ui/primitives';

interface MealsViewProps {
  household: Household;
  uid: string;
  memory?: HouseholdMemory | null;
  inventory: InventoryItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  shoppingList: ShoppingItem[];
  initialAction?: string | null;
  onActionHandled?: () => void;
  onOpenWhatToCook?: (defaultIntent?: CookingMealIntent) => void;
  onStartCooking?: (recipe: CookingModeRecipe) => void;
  onNotify: (msg: string) => void;
}

type MealsTab = 'today' | 'week' | 'history';

export function MealsView({
  household,
  uid,
  memory = null,
  inventory,
  meals,
  weeklyPlan,
  shoppingList,
  initialAction,
  onActionHandled,
  onOpenWhatToCook,
  onStartCooking,
  onNotify,
}: MealsViewProps) {
  const [tab, setTab] = useState<MealsTab>(() =>
    initialAction === 'week' || initialAction === 'history' ? initialAction : 'today'
  );

  // --- Today's Recipes State ---
  const [servings, setServings] = useState(household.peopleCount || 2);
  const [mealType, setMealType] = useState<MealSlot>('comida');
  const [extraNote, setExtraNote] = useState('');
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [recipesError, setRecipesError] = useState('');
  const [recipes, setRecipes] = useState<RecipeSuggestion[]>([]);
  const [excludedExpired, setExcludedExpired] = useState<string[]>([]);
  const [expandedRecipeIdx, setExpandedRecipeIdx] = useState<number | null>(0);

  // Confirm cooked modal (supports both Today recipes and Weekly plan entries)
  const [cookingRecipe, setCookingRecipe] = useState<RecipeSuggestion | null>(null);
  const [cookingPlanEntryId, setCookingPlanEntryId] = useState<string | undefined>(undefined);
  const [cookingMealSlot, setCookingMealSlot] = useState<MealSlot>('comida');
  const [deductionDraft, setDeductionDraft] = useState<
    Array<{ itemId: string; name: string; currentQty: number; deductQty: number; unit: string }>
  >([]);
  const [savingCook, setSavingCook] = useState(false);

  // --- Weekly Planner State (Advanced 1-7 days, slots, optional dessert, prep time, budget) ---
  const [planDaysCount, setPlanDaysCount] = useState<number>(7);
  const [planSlots, setPlanSlots] = useState<{ desayuno: boolean; comida: boolean; cena: boolean }>({
    desayuno: false,
    comida: true,
    cena: true,
  });
  const [planIncludeDessert, setPlanIncludeDessert] = useState<boolean>(false);
  const [planDesserts, setPlanDesserts] = useState<
    Array<{ dayOfWeek: DayOfWeek; dessertName: string; missingIngredients: string[] }>
  >([]);
  const [planMaxPrepMinutes, setPlanMaxPrepMinutes] = useState<number>(
    memory?.availableCookingMinutes || 35
  );
  const [planBudget, setPlanBudget] = useState<BudgetLevel>(
    memory?.budgetLevel || 'equilibrado'
  );
  const [replacingEntryId, setReplacingEntryId] = useState<string | null>(null);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [weekError, setWeekError] = useState('');
  const [showAddPlanModal, setShowAddPlanModal] = useState(false);
  const [manualPlanDay, setManualPlanDay] = useState<DayOfWeek>('lunes');
  const [manualPlanSlot, setManualPlanSlot] = useState<MealSlot>('comida');
  const [manualPlanDish, setManualPlanDish] = useState('');
  const [manualPlanMissing, setManualPlanMissing] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  // --- History State ---
  const [historySearch, setHistorySearch] = useState('');
  const [historyPeriod, setHistoryPeriod] = useState<'todas' | 'ayer' | 'semana' | 'mes'>('todas');
  const [showManualMealModal, setShowManualMealModal] = useState(false);
  const [manualMealName, setManualMealName] = useState('');
  const [manualMealDate, setManualMealDate] = useState(getTodayISO());
  const [manualMealType, setManualMealType] = useState<MealSlot>('comida');
  const [manualMealIngredients, setManualMealIngredients] = useState('');

  useEffect(() => {
    if (initialAction) {
      onActionHandled?.();
    }
  }, [initialAction, onActionHandled]);

  // ---------------------------------------------------------------------------
  // TODAY'S RECIPES (Gemini)
  // ---------------------------------------------------------------------------
  const handleAskRecipes = async () => {
    setRecipesError('');
    setLoadingRecipes(true);
    try {
      const res = await authorizedFetch('/api/ai/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inventory,
          meals,
          household,
          memory,
          servings,
          mealType,
          extraNote,
          forceRefresh: recipes.length > 0,
          excludeDishes: recipes.map((r) => r.dishName),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRecipesError(data.error || 'No se pudieron obtener recetas ahora mismo.');
        return;
      }
      setRecipes(Array.isArray(data.recipes) ? data.recipes : []);
      setExcludedExpired(Array.isArray(data.excludedExpired) ? data.excludedExpired : []);
      setExpandedRecipeIdx(0);
    } catch {
      setRecipesError('No se pudo conectar con el asistente de cocina. Comprueba tu conexión.');
    } finally {
      setLoadingRecipes(false);
    }
  };

  const handleAddMissingRecipeItems = async (recipe: RecipeSuggestion) => {
    if (!recipe.missingIngredients.length) return;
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
        `Lista de compra actualizada (${added} añadidos, ${updated} sumados) para «${recipe.dishName}».`
      );
    } catch {
      onNotify('No se pudieron añadir los ingredientes a tu lista de la compra. Inténtalo de nuevo.');
    }
  };

  const openCookConfirmation = (recipe: RecipeSuggestion) => {
    const matched: Array<{
      itemId: string;
      name: string;
      currentQty: number;
      deductQty: number;
      unit: string;
    }> = [];

    for (const ing of recipe.availableIngredients) {
      const inv =
        (ing.inventoryItemId && inventory.find((i) => i.id === ing.inventoryItemId)) ||
        inventory.find(
          (i) =>
            i.group === 'alimentacion' &&
            (i.name.toLowerCase().includes(ing.name.toLowerCase()) ||
              ing.name.toLowerCase().includes(i.name.toLowerCase()))
        );
      if (inv && !matched.some((m) => m.itemId === inv.id)) {
        const suggested =
          typeof ing.suggestedDeductQty === 'number' && ing.suggestedDeductQty > 0
            ? Math.min(inv.quantity, ing.suggestedDeductQty)
            : Math.min(inv.quantity, inv.unit === 'gramos' || inv.unit === 'mililitros' ? 200 : 1);
        matched.push({
          itemId: inv.id,
          name: inv.name,
          currentQty: inv.quantity,
          deductQty: Math.round(suggested * 100) / 100,
          unit: inv.unit,
        });
      }
    }

    setDeductionDraft(matched);
    setCookingPlanEntryId(undefined);
    setCookingMealSlot(mealType);
    setCookingRecipe(recipe);
  };

  const openPlanCookConfirmation = (entry: WeeklyMealPlan) => {
    const matched: Array<{
      itemId: string;
      name: string;
      currentQty: number;
      deductQty: number;
      unit: string;
    }> = [];

    for (const ingText of entry.ingredients || []) {
      const cleanIng = ingText.split('·')[0].trim().toLowerCase();
      if (!cleanIng) continue;
      const inv = inventory.find(
        (i) =>
          i.group === 'alimentacion' &&
          i.quantity > 0 &&
          (i.name.toLowerCase().includes(cleanIng) || cleanIng.includes(i.name.toLowerCase()))
      );
      if (inv && !matched.some((m) => m.itemId === inv.id)) {
        const suggested = Math.min(
          inv.quantity,
          inv.unit === 'gramos' || inv.unit === 'mililitros' ? 200 : 1
        );
        matched.push({
          itemId: inv.id,
          name: inv.name,
          currentQty: inv.quantity,
          deductQty: Math.round(suggested * 100) / 100,
          unit: inv.unit,
        });
      }
    }

    setDeductionDraft(matched);
    setCookingPlanEntryId(entry.id);
    setCookingMealSlot(entry.slot);
    setCookingRecipe({
      dishName: entry.dishName,
      prepTime: entry.prepTime || '30 min',
      difficulty: 'Fácil',
      servings: entry.servings || household.peopleCount || 2,
      summary: 'Del menú semanal',
      usesExpiringItems: [],
      availableIngredients: (entry.ingredients || []).map((name) => ({ name, amount: '' })),
      missingIngredients: [],
      steps: entry.steps || [],
      imageCategory: entry.imageCategory || 'cuchara',
    });
  };

  const handleConfirmCooked = async () => {
    if (!cookingRecipe) return;
    setSavingCook(true);
    try {
      const deductions = deductionDraft
        .filter((d) => d.deductQty > 0)
        .map((d) => ({
          itemId: d.itemId,
          newQuantity: Math.max(0, Math.round((d.currentQty - d.deductQty) * 100) / 100),
        }));

      await recordCookedMealAndDeduct(
        household,
        uid,
        {
          dishName: cookingRecipe.dishName,
          mealDate: getTodayISO(),
          mealType: cookingMealSlot,
          mainIngredients: cookingRecipe.availableIngredients.map((i) => i.name).slice(0, 10),
          servings: cookingRecipe.servings || servings,
          recipeSummary: `${cookingRecipe.summary}\n\nPasos:\n${cookingRecipe.steps
            .map((s, i) => `${i + 1}. ${s}`)
            .join('\n')}`,
          imageCategory: cookingRecipe.imageCategory || 'cuchara',
        },
        deductions,
        cookingPlanEntryId
      );

      setCookingRecipe(null);
      setCookingPlanEntryId(undefined);
      onNotify(`¡Anotado! «${cookingRecipe.dishName}» guardado en Comidas anteriores y despensa actualizada.`);
    } catch {
      onNotify('No se pudo guardar esta comida ahora mismo. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSavingCook(false);
    }
  };

  // ---------------------------------------------------------------------------
  // WEEKLY PLANNER (Gemini + Manual)
  // ---------------------------------------------------------------------------
  const currentWeekStart = getCurrentWeekMondayISO();
  const currentWeekEntries = useMemo(
    () => weeklyPlan.filter((p) => p.weekStart === currentWeekStart),
    [weeklyPlan, currentWeekStart]
  );

  const handleGenerateWeeklyProposal = async () => {
    const selectedSlots: MealSlot[] = (['desayuno', 'comida', 'cena'] as const).filter(
      (s) => planSlots[s]
    );
    if (selectedSlots.length === 0) {
      setWeekError('Marca al menos una toma (Desayuno, Comida o Cena).');
      return;
    }

    setWeekError('');
    setLoadingWeek(true);
    try {
      const res = await authorizedFetch('/api/ai/weekly-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inventory,
          meals,
          household,
          memory,
          daysCount: planDaysCount,
          slots: selectedSlots,
          includeBreakfast: planSlots.desayuno,
          includeDessert: planIncludeDessert,
          maxPrepMinutes: planMaxPrepMinutes,
          budgetLevel: planBudget,
          forceRefresh: currentWeekEntries.length > 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWeekError(data.error || 'No se pudo generar la propuesta semanal.');
        return;
      }

      const generated = Array.isArray(data.plan) ? data.plan : [];
      const generatedDesserts = Array.isArray(data.desserts) ? data.desserts : [];
      setPlanDesserts(generatedDesserts);

      if (generated.length === 0) {
        setWeekError('No se devolvieron platos para el menú semanal. Inténtalo de nuevo.');
        return;
      }

      // Remove existing pending entries for this week so proposals stay clean (accepted/cooked stay untouched)
      for (const old of currentWeekEntries.filter((e) => e.status === 'pendiente')) {
        await deleteWeeklyPlanEntry(household.id, old.id);
      }

      await saveWeeklyPlanEntries(
        household,
        uid,
        generated.map((item: Record<string, unknown>) => ({
          weekStart: currentWeekStart,
          dayOfWeek: item.dayOfWeek as DayOfWeek,
          slot: item.slot as MealSlot,
          dishName: String(item.dishName || 'Plato casero'),
          prepTime: String(item.prepTime || '30 min'),
          servings: household.peopleCount || 2,
          ingredients: Array.isArray(item.ingredients) ? item.ingredients.map(String) : [],
          missingIngredients: Array.isArray(item.missingIngredients)
            ? item.missingIngredients.map(String)
            : [],
          steps: Array.isArray(item.steps) ? item.steps.map(String) : [],
          imageCategory: (item.imageCategory as ImageCategory) || 'cuchara',
          status: 'pendiente',
        }))
      );
      onNotify('Propuesta de menú lista. Puedes aceptar, cambiar o quitar cualquier plato.');
    } catch {
      setWeekError('Error de conexión al proponer el menú semanal.');
    } finally {
      setLoadingWeek(false);
    }
  };

  const handleAcceptWholeWeekAndSyncShopping = async () => {
    const activeEntries = currentWeekEntries.filter((e) => e.status !== 'cocinado');
    if (activeEntries.length === 0) return;

    setSavingPlan(true);
    try {
      for (const entry of activeEntries) {
        if (entry.status === 'pendiente') {
          await updateWeeklyPlanEntry(household.id, entry.id, { status: 'aceptado' });
        }
      }

      const rawMissing: string[] = [
        ...activeEntries.flatMap((entry) => entry.missingIngredients || []),
        ...planDesserts.flatMap((d) => d.missingIngredients || []),
      ];

      const groupedMissing = groupMenuMissingIngredients(
        rawMissing,
        inventory,
        memory?.stapleIngredients || []
      );

      if (groupedMissing.length > 0) {
        const { added, updated } = await upsertShoppingItems(
          household,
          uid,
          shoppingList,
          groupedMissing.map((item) => ({
            name: item.name,
            category: item.category,
            quantity: item.quantity,
            unit: item.unit,
            source: 'receta',
            notes: 'Del menú confeccionado',
          }))
        );
        onNotify(
          `Menú aceptado. Ingredientes faltantes agrupados y pasados a Mi compra (${added} nuevos, ${updated} sumados).`
        );
      } else {
        onNotify('Menú aceptado. Tienes todos los ingredientes necesarios en casa.');
      }
    } catch {
      onNotify('No se pudo aceptar y sincronizar el menú ahora mismo. Inténtalo de nuevo.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleReplaceSinglePlanEntry = async (entry: WeeklyMealPlan) => {
    setReplacingEntryId(entry.id);
    setWeekError('');
    try {
      const res = await authorizedFetch('/api/ai/replace-meal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayOfWeek: entry.dayOfWeek,
          slot: entry.slot,
          currentDishName: entry.dishName,
          otherWeekDishes: currentWeekEntries
            .filter((e) => e.id !== entry.id)
            .map((e) => e.dishName),
          inventory,
          meals,
          household,
          memory,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWeekError(data.error || 'No se pudo cambiar este plato.');
        return;
      }
      await updateWeeklyPlanEntry(household.id, entry.id, {
        dishName: data.dishName,
        prepTime: data.prepTime,
        ingredients: data.ingredients,
        missingIngredients: data.missingIngredients,
        steps: data.steps,
        imageCategory: data.imageCategory,
      });
      onNotify(`Plato cambiado a «${data.dishName}» sin alterar el resto del menú.`);
    } catch {
      setWeekError('Error de conexión al cambiar este plato.');
    } finally {
      setReplacingEntryId(null);
    }
  };

  const handleMarkPlanEntryCooked = (entry: WeeklyMealPlan) => {
    // Open explicit confirmation modal so inventory is never silently deducted
    openPlanCookConfirmation(entry);
  };

  const handleSaveManualPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPlanDish.trim()) return;
    setSavingPlan(true);
    try {
      const missingArr = manualPlanMissing
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await saveWeeklyPlanEntries(household, uid, [
        {
          weekStart: currentWeekStart,
          dayOfWeek: manualPlanDay,
          slot: manualPlanSlot,
          dishName: manualPlanDish.trim(),
          prepTime: 'Casero',
          servings: household.peopleCount || 2,
          ingredients: [],
          missingIngredients: missingArr,
          steps: [],
          imageCategory: 'cuchara',
          status: 'aceptado',
        },
      ]);
      setManualPlanDish('');
      setManualPlanMissing('');
      setShowAddPlanModal(false);
      onNotify('Plato añadido al menú semanal.');
    } catch {
      onNotify('No se pudo añadir el plato al menú semanal. Inténtalo de nuevo.');
    } finally {
      setSavingPlan(false);
    }
  };

  // ---------------------------------------------------------------------------
  // MEAL HISTORY FILTERING
  // ---------------------------------------------------------------------------
  const filteredHistory = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return meals
      .filter((m) => {
        if (historySearch.trim()) {
          const q = historySearch.trim().toLowerCase();
          if (
            !m.dishName.toLowerCase().includes(q) &&
            !(m.mainIngredients || []).some((i) => i.toLowerCase().includes(q))
          ) {
            return false;
          }
        }
        if (historyPeriod === 'todas') return true;
        const parts = m.mealDate.split('-').map(Number);
        if (parts.length !== 3) return false;
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        const diffDays = Math.round((today.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
        if (historyPeriod === 'ayer') return diffDays === 1;
        if (historyPeriod === 'semana') return diffDays >= 0 && diffDays <= 7;
        if (historyPeriod === 'mes') return diffDays >= 0 && diffDays <= 31;
        return true;
      })
      .sort((a, b) => b.mealDate.localeCompare(a.mealDate));
  }, [meals, historySearch, historyPeriod]);

  const handleSaveManualMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualMealName.trim()) return;
    try {
      await recordCookedMealAndDeduct(
        household,
        uid,
        {
          dishName: manualMealName.trim(),
          mealDate: manualMealDate || getTodayISO(),
          mealType: manualMealType,
          mainIngredients: manualMealIngredients
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          servings: household.peopleCount || 2,
          recipeSummary: 'Registrado manualmente',
          imageCategory: 'cuchara',
        },
        []
      );
      setManualMealName('');
      setManualMealIngredients('');
      setShowManualMealModal(false);
      onNotify('Comida registrada en Comidas anteriores.');
    } catch {
      onNotify('No se pudo registrar esta comida ahora mismo. Inténtalo de nuevo.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Title & 3-Tab Segmented Switch */}
      <PageHeader
        title="Comidas"
        actions={
          <SegmentedControl
            ariaLabel="Secciones de comidas"
            value={tab}
            onChange={setTab}
            fullWidthMobile
            options={[
              { id: 'today', label: '¿Qué cocinamos?', shortLabel: 'Hoy', icon: ChefHat },
              { id: 'week', label: 'Menú semanal', shortLabel: 'Semana', icon: CalendarDays },
              { id: 'history', label: 'Anteriores', icon: History },
            ]}
          />
        }
      />

      {/* ===================================================================== */}
      {/* TAB 1: ¿QUÉ COCINAMOS HOY? */}
      {/* ===================================================================== */}
      {tab === 'today' && (
        <div className="space-y-6">
          {/* Star Feature Entry: "¿Qué puedo cocinar?" with Photos */}
          {onOpenWhatToCook && (
            <section
              aria-label="¿Qué puedo cocinar con tus fotos?"
              className="rounded-3xl bg-cream border border-cream-line p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_2px_10px_rgba(11,47,80,0.04)]"
            >
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <TomatitoAvatar size={52} className="shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy leading-tight">
                    ¿Qué puedo cocinar?
                  </h2>
                  <p className="mt-0.5 text-sm text-ink-secondary leading-relaxed">
                    Enséñame qué alimentos tienes y te doy ideas para preparar.
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                size="lg"
                onClick={() => onOpenWhatToCook()}
                className="w-full sm:w-auto shrink-0"
              >
                <Camera className="h-5 w-5 shrink-0" />
                <span>Hacer foto a mis alimentos</span>
              </Button>
            </section>
          )}

          <SurfaceCard className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-4">
                <FieldLabel>¿Para qué momento?</FieldLabel>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'comida', label: 'Comida' },
                      { id: 'cena', label: 'Cena' },
                      { id: 'desayuno', label: 'Desayuno' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMealType(m.id)}
                      aria-pressed={mealType === m.id}
                      className={`min-h-[46px] rounded-xl border text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                        mealType === m.id
                          ? 'border-navy bg-navy text-white'
                          : 'border-line-strong bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-navy'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="md:col-span-3">
                <FieldLabel>¿Cuántas personas comen?</FieldLabel>
                <QuantityStepper
                  value={servings}
                  unitLabel={servings === 1 ? 'persona' : 'personas'}
                  onDecrement={() => setServings((s) => Math.max(1, s - 1))}
                  onIncrement={() => setServings((s) => Math.min(20, s + 1))}
                  decrementLabel="Reducir personas"
                  incrementLabel="Aumentar personas"
                />
              </div>

              <div className="md:col-span-5">
                <FieldLabel htmlFor="extra-meal-note">
                  ¿Te apetece algo en especial? (opcional)
                </FieldLabel>
                <FieldInput
                  id="extra-meal-note"
                  type="text"
                  maxLength={200}
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder="Ej: Algo rápido, de cuchara, ligero para cenar..."
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-line-subtle">
              <p className="text-sm text-ink-muted leading-relaxed">
                Consultaremos tus alimentos reales en casa, priorizaremos los próximos a caducar y evitaremos repetir platos de los últimos{' '}
                <strong className="text-ink tabular-nums">{household.repeatIntervalDays} días</strong>.
              </p>
              <Button
                variant="primary"
                size="lg"
                disabled={loadingRecipes}
                onClick={handleAskRecipes}
                className="w-full sm:w-auto"
              >
                {loadingRecipes ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span>Buscando recetas...</span>
                  </>
                ) : (
                  <>
                    <ChefHat className="h-5 w-5" />
                    <span>¿Qué cocinamos hoy?</span>
                  </>
                )}
              </Button>
            </div>
          </SurfaceCard>

          {recipesError && <StatusBanner tone="danger">{recipesError}</StatusBanner>}

          {excludedExpired.length > 0 && (
            <StatusBanner tone="warning">
              <strong>Aviso importante:</strong> No hemos incluido {excludedExpired.join(', ')} porque su fecha de caducidad ya ha pasado. Recuerda revisar siempre el aspecto y olor de los alimentos antes de cocinar.
            </StatusBanner>
          )}

          {loadingRecipes && recipes.length === 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <SkeletonCard rows={4} />
              <SkeletonCard rows={4} />
            </div>
          )}

          {recipes.length > 0 && (
            <div className="space-y-5">
              <p className="text-sm text-ink-muted">
                Comprueba siempre el buen estado de los alimentos frescos antes de cocinar; la fecha anotada es una ayuda orientativa.
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {recipes.map((recipe, idx) => {
                  const isExpanded = expandedRecipeIdx === idx;
                  const totalIngredients =
                    recipe.availableIngredients.length + recipe.missingIngredients.length;
                  const matchPct =
                    totalIngredients > 0
                      ? Math.round((recipe.availableIngredients.length / totalIngredients) * 100)
                      : 100;

                  return (
                    <SurfaceCard
                      as="article"
                      key={`${recipe.dishName}-${idx}`}
                      padding="none"
                      className="overflow-hidden flex flex-col rounded-[26px]"
                    >
                      {/* Edge-to-Edge Food Photography Hero */}
                      <div className="relative aspect-[16/10] w-full bg-cream">
                        <Image
                          src={getRecipeImagePath(recipe.imageCategory, recipe.dishName, mealType)}
                          alt={recipe.dishName}
                          fill
                          sizes="(max-width: 1024px) 100vw, 50vw"
                          referrerPolicy="no-referrer"
                          className="object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-navy/35 via-transparent to-transparent" />
                      </div>

                      {/* Overlapping Rounded White Content Sheet (Figma Screen 2) */}
                      <div className="relative z-10 -mt-5 rounded-t-[26px] bg-surface px-5 sm:px-6 pt-5 pb-6 flex-1 flex flex-col justify-between space-y-5">
                        <div className="space-y-4">
                          {/* Title + Real Pantry Match % */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-navy leading-tight break-words">
                                {recipe.dishName}
                              </h2>
                              {recipe.labels && recipe.labels.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {recipe.labels.slice(0, 3).map((lbl) => (
                                    <span
                                      key={lbl}
                                      className="rounded-md bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary"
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

                          {/* 3-Column Soft Neutral Metric Tiles (Figma Screen 2) */}
                          <div className="grid grid-cols-3 gap-2.5">
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-3 text-center">
                              <Clock className="h-4 w-4 text-brand mx-auto" />
                              <p className="mt-1 text-[11px] font-medium text-ink-muted">Tiempo</p>
                              <p className="mt-0.5 text-xs sm:text-sm font-extrabold text-navy tabular-nums">
                                {recipe.prepTime}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-3 text-center">
                              <Users className="h-4 w-4 text-warning mx-auto" />
                              <p className="mt-1 text-[11px] font-medium text-ink-muted">Raciones</p>
                              <p className="mt-0.5 text-xs sm:text-sm font-extrabold text-navy tabular-nums">
                                {recipe.servings} pers.
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas border border-line-subtle p-3 text-center">
                              <ChefHat className="h-4 w-4 text-navy mx-auto" />
                              <p className="mt-1 text-[11px] font-medium text-ink-muted">Dificultad</p>
                              <p className="mt-0.5 text-xs sm:text-sm font-extrabold text-navy">
                                {recipe.difficulty}
                              </p>
                            </div>
                          </div>

                          {recipe.nutritionNote && (
                            <div className="flex items-start gap-2.5 rounded-2xl bg-cream border border-cream-line px-3.5 py-2.5 text-xs sm:text-sm text-navy">
                              <Leaf className="h-4 w-4 shrink-0 mt-0.5 text-brand" />
                              <p className="leading-relaxed">{recipe.nutritionNote}</p>
                            </div>
                          )}

                          {recipe.usesExpiringItems.length > 0 && (
                            <p className="text-sm font-semibold text-warning-ink bg-warning-soft border border-warning-line rounded-2xl px-3.5 py-2.5">
                              Aprovecha próximos a caducar: {recipe.usesExpiringItems.join(', ')}
                            </p>
                          )}

                          {/* Primary Start Cooking CTA prominently placed like Figma Screen 2 */}
                          {onStartCooking && (
                            <Button
                              variant="primary"
                              size="lg"
                              fullWidth
                              onClick={() =>
                                onStartCooking({
                                  dishName: recipe.dishName,
                                  prepTime: recipe.prepTime,
                                  servings: recipe.servings,
                                  difficulty: recipe.difficulty,
                                  summary: recipe.summary,
                                  nutritionNote: recipe.nutritionNote,
                                  ingredients: [
                                    ...recipe.availableIngredients.map((i) =>
                                      i.amount ? `${i.name} · ${i.amount}` : i.name
                                    ),
                                    ...recipe.missingIngredients.map(
                                      (m) => `${m.name} · ${m.quantity} ${m.unit}`
                                    ),
                                  ],
                                  steps: recipe.steps,
                                  imageCategory: recipe.imageCategory,
                                  mealSlot: mealType,
                                  deductionHints: recipe.availableIngredients.map((i) => ({
                                    name: i.name,
                                    inventoryItemId: i.inventoryItemId,
                                    suggestedDeductQty: i.suggestedDeductQty,
                                  })),
                                })
                              }
                            >
                              <ChefHat className="h-5 w-5 shrink-0" />
                              <span>Empezar a cocinar</span>
                            </Button>
                          )}

                          {/* Clean Ingredients Section */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div className="rounded-2xl bg-brand-soft/45 border border-brand-line/70 p-3.5">
                              <h3 className="text-xs font-extrabold uppercase tracking-wide text-brand-ink mb-2 tabular-nums">
                                Ya tienes en casa ({recipe.availableIngredients.length})
                              </h3>
                              <ul className="space-y-1.5 text-sm text-navy">
                                {recipe.availableIngredients.map((ing, i) => (
                                  <li key={i} className="flex items-baseline justify-between gap-2">
                                    <span className="font-medium truncate">{ing.name}</span>
                                    <span className="text-xs text-ink-muted shrink-0 tabular-nums">
                                      {ing.amount}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <div className="rounded-2xl bg-surface-subtle border border-line-subtle p-3.5">
                              <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-secondary mb-2 tabular-nums">
                                Te falta ({recipe.missingIngredients.length})
                              </h3>
                              {recipe.missingIngredients.length === 0 ? (
                                <p className="text-sm text-brand font-semibold">
                                  ¡Tienes todo lo necesario!
                                </p>
                              ) : (
                                <ul className="space-y-1.5 text-sm text-ink-secondary">
                                  {recipe.missingIngredients.map((m, i) => (
                                    <li key={i} className="flex items-baseline justify-between gap-2">
                                      <span className="font-medium truncate">{m.name}</span>
                                      <span className="text-xs text-ink-muted shrink-0 tabular-nums">
                                        {m.quantity} {m.unit}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedRecipeIdx(isExpanded ? null : idx)}
                            aria-expanded={isExpanded}
                            className="inline-flex min-h-[42px] items-center gap-1.5 text-sm font-semibold text-brand hover:underline cursor-pointer"
                          >
                            {isExpanded ? (
                              <>
                                <span>Ocultar preparación paso a paso</span>
                                <ChevronUp className="h-4 w-4" />
                              </>
                            ) : (
                              <>
                                <span>Ver preparación paso a paso ({recipe.steps.length} pasos)</span>
                                <ChevronDown className="h-4 w-4" />
                              </>
                            )}
                          </button>

                          {isExpanded && (
                            <ol className="space-y-2.5 text-[15px] text-ink list-decimal list-inside bg-surface-subtle border border-line-subtle rounded-2xl p-4">
                              {recipe.steps.map((step, sIdx) => (
                                <li key={sIdx} className="leading-relaxed">
                                  {step}
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>

                        <div className="pt-4 border-t border-line-subtle flex flex-col gap-2.5">
                          <div className="flex flex-col sm:flex-row gap-2.5">
                            {recipe.missingIngredients.length > 0 && (
                              <Button
                                variant="tonal"
                                onClick={() => handleAddMissingRecipeItems(recipe)}
                                className="flex-1"
                              >
                                <ShoppingCart className="h-4 w-4 shrink-0" />
                                <span>Añadir lo que falta</span>
                              </Button>
                            )}
                            <Button
                              variant={onStartCooking ? 'secondary' : 'primary'}
                              onClick={() => openCookConfirmation(recipe)}
                              className="flex-1"
                            >
                              <CheckCircle2 className="h-4 w-4 shrink-0" />
                              <span>Ya he preparado esta comida</span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    </SurfaceCard>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MENÚ SEMANAL */}
      {/* ===================================================================== */}
      {tab === 'week' && (
        <div className="space-y-6">
          <SurfaceCard className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-extrabold text-navy">
                  Semana del {formatSpanishDate(currentWeekStart)}
                </h2>
                <p className="text-sm text-ink-secondary mt-0.5">
                  Tomatito tiene en cuenta tus alimentos en casa, caducidades, gustos y tiempo de cocina.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="secondary" onClick={() => setShowAddPlanModal(true)}>
                  <Plus className="h-4 w-4" />
                  <span>Añadir plato</span>
                </Button>
                <Button
                  variant="primary"
                  disabled={loadingWeek}
                  onClick={handleGenerateWeeklyProposal}
                >
                  {loadingWeek ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Confeccionando menú...</span>
                    </>
                  ) : (
                    <>
                      <CalendarDays className="h-4 w-4" />
                      <span>
                        Confeccionar mi menú ({planDaysCount}{' '}
                        {planDaysCount === 1 ? 'día' : 'días'})
                      </span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Advanced menu controls: Days (1-7), Meal slots + Optional Dessert, Prep time, Budget */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-4 border-t border-line-subtle">
              <div>
                <FieldLabel className="text-xs">Número de días</FieldLabel>
                <FieldSelect
                  value={planDaysCount}
                  onChange={(e) => setPlanDaysCount(Number(e.target.value))}
                  className="font-semibold"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'día' : 'días'}
                    </option>
                  ))}
                </FieldSelect>
              </div>

              <div>
                <span className="block text-xs font-semibold text-navy mb-1.5">
                  Comidas a incluir
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'desayuno', label: 'Desayuno' },
                      { id: 'comida', label: 'Comida' },
                      { id: 'cena', label: 'Cena' },
                    ] as const
                  ).map((s) => (
                    <label
                      key={s.id}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold cursor-pointer transition-[background-color,border-color,color] duration-150 ${
                        planSlots[s.id]
                          ? 'border-brand-line bg-brand-soft text-brand-ink'
                          : 'border-line-strong bg-surface-subtle text-ink-secondary'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={planSlots[s.id]}
                        onChange={(e) =>
                          setPlanSlots((prev) => ({ ...prev, [s.id]: e.target.checked }))
                        }
                        className="h-4 w-4 accent-brand rounded"
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                  <label
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold cursor-pointer transition-[background-color,border-color,color] duration-150 ${
                      planIncludeDessert
                        ? 'border-brand-line bg-brand-soft text-brand-ink'
                        : 'border-line-strong bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={planIncludeDessert}
                      onChange={(e) => setPlanIncludeDessert(e.target.checked)}
                      className="h-4 w-4 accent-brand rounded"
                    />
                    <span>Postre opcional</span>
                  </label>
                </div>
              </div>

              <div>
                <FieldLabel className="text-xs">Tiempo máximo por plato</FieldLabel>
                <FieldSelect
                  value={planMaxPrepMinutes}
                  onChange={(e) => setPlanMaxPrepMinutes(Number(e.target.value))}
                  className="font-semibold"
                >
                  <option value={20}>Rápido (hasta 20 min)</option>
                  <option value={35}>Normal (hasta 35 min)</option>
                  <option value={60}>Con calma (hasta 60 min)</option>
                  <option value={0}>Sin límite de tiempo</option>
                </FieldSelect>
              </div>

              <div>
                <FieldLabel className="text-xs">Presupuesto</FieldLabel>
                <FieldSelect
                  value={planBudget}
                  onChange={(e) => setPlanBudget(e.target.value as BudgetLevel)}
                  className="font-semibold"
                >
                  <option value="economico">Económico</option>
                  <option value="equilibrado">Equilibrado</option>
                  <option value="flexible">Flexible</option>
                </FieldSelect>
              </div>
            </div>
          </SurfaceCard>

          {weekError && <StatusBanner tone="danger">{weekError}</StatusBanner>}

          {loadingWeek && currentWeekEntries.length === 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <SkeletonCard rows={3} />
              <SkeletonCard rows={3} />
              <SkeletonCard rows={3} />
            </div>
          )}

          {currentWeekEntries.length > 0 && (
            <div className="rounded-3xl bg-cream border border-cream-line p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="font-display text-base font-extrabold text-navy">
                  ¿Te gusta este menú para la semana?
                </p>
                <p className="text-sm text-ink-secondary mt-0.5 leading-relaxed">
                  Puedes quitar o cambiar cualquier plato. Cuando quieras, acéptalo y pasaremos automáticamente los ingredientes que falten a tu lista de la compra.
                </p>
              </div>
              <Button
                variant="primary"
                size="lg"
                disabled={savingPlan}
                onClick={handleAcceptWholeWeekAndSyncShopping}
                className="w-full sm:w-auto shrink-0"
              >
                <ShoppingCart className="h-5 w-5 shrink-0" />
                <span>Aceptar menú y pasar faltantes</span>
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {DAYS_OF_WEEK.map((day) => {
              const dayMeals = currentWeekEntries
                .filter((e) => e.dayOfWeek === day.id)
                .sort((a, b) => {
                  const order = { desayuno: 0, comida: 1, cena: 2 };
                  return order[a.slot] - order[b.slot];
                });

              return (
                <SurfaceCard
                  key={day.id}
                  padding="sm"
                  className="flex flex-col justify-between space-y-4"
                >
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-line-subtle">
                      <h3 className="font-display text-lg font-extrabold text-navy">{day.label}</h3>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setManualPlanDay(day.id);
                          setShowAddPlanModal(true);
                        }}
                        className="text-brand hover:bg-brand-soft hover:text-brand-ink"
                      >
                        + Añadir
                      </Button>
                    </div>

                    {dayMeals.length === 0 ? (
                      <p className="py-5 text-sm text-ink-muted">Sin comidas planificadas.</p>
                    ) : (
                      <div className="divide-y divide-line-subtle mt-1">
                        {dayMeals.map((entry) => {
                          const slotLabel =
                            entry.slot === 'comida'
                              ? 'Comida'
                              : entry.slot === 'cena'
                                ? 'Cena'
                                : 'Desayuno';
                          return (
                            <div key={entry.id} className="py-3.5 space-y-2.5">
                              <div className="flex items-start justify-between gap-2.5">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-line bg-cream">
                                    <Image
                                      src={getRecipeImagePath(
                                        entry.imageCategory,
                                        entry.dishName,
                                        entry.slot
                                      )}
                                      alt={entry.dishName}
                                      fill
                                      sizes="48px"
                                      referrerPolicy="no-referrer"
                                      className="object-cover"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-brand">
                                      {slotLabel} ·{' '}
                                      {entry.status === 'cocinado'
                                        ? 'Preparado'
                                        : entry.status === 'aceptado'
                                          ? 'Aceptado'
                                          : 'Propuesta'}
                                    </p>
                                    <p className="font-display text-base font-bold text-navy mt-0.5 leading-snug break-words">
                                      {entry.dishName}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void deleteWeeklyPlanEntry(household.id, entry.id).catch(() => {
                                      onNotify('No se pudo quitar este plato del menú.');
                                    });
                                  }}
                                  aria-label={`Quitar ${entry.dishName}`}
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-danger-soft hover:text-danger transition-colors cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>

                              {entry.missingIngredients.length > 0 && (
                                <p className="text-xs font-medium text-warning-ink break-words">
                                  Falta: {entry.missingIngredients.join(', ')}
                                </p>
                              )}

                                {entry.status !== 'cocinado' && (
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    {onStartCooking && (
                                      <Button
                                        variant="primary"
                                        size="sm"
                                        onClick={() =>
                                          onStartCooking({
                                            dishName: entry.dishName,
                                            prepTime: entry.prepTime || '30 min',
                                            servings: entry.servings || household.peopleCount || 2,
                                            summary: 'Del menú semanal',
                                            ingredients: entry.ingredients || [],
                                            steps: entry.steps || [],
                                            imageCategory: entry.imageCategory || 'cuchara',
                                            mealSlot: entry.slot,
                                            planEntryId: entry.id,
                                          })
                                        }
                                        className="min-h-[36px] px-3 text-xs"
                                      >
                                        <Play className="h-3.5 w-3.5" />
                                        <span>Vamos a cocinar</span>
                                      </Button>
                                    )}
                                    {entry.status === 'pendiente' && (
                                      <Button
                                        variant="tonal"
                                        size="sm"
                                        onClick={() => {
                                          void updateWeeklyPlanEntry(household.id, entry.id, {
                                            status: 'aceptado',
                                          }).catch(() => {
                                            onNotify('No se pudo aceptar este plato ahora mismo.');
                                          });
                                        }}
                                        className="min-h-[36px] px-3 text-xs"
                                      >
                                        <Check className="h-3.5 w-3.5" />
                                        <span>Aceptar</span>
                                      </Button>
                                    )}
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={replacingEntryId === entry.id}
                                      onClick={() => handleReplaceSinglePlanEntry(entry)}
                                      className="min-h-[36px] px-3 text-xs"
                                    >
                                      {replacingEntryId === entry.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <RefreshCw className="h-3.5 w-3.5" />
                                      )}
                                      <span>Cambiar plato</span>
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleMarkPlanEntryCooked(entry)}
                                      className="min-h-[36px] px-3 text-xs border border-line"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      <span>Ya preparado</span>
                                    </Button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {planDesserts
                            .filter((d) => d.dayOfWeek === day.id)
                            .map((dessert, dIdx) => (
                              <div key={`dessert_${dIdx}`} className="py-3 space-y-1">
                                <p className="text-xs font-semibold text-brand">
                                  Postre saludable sugerido
                                </p>
                                <p className="text-sm font-bold text-ink">{dessert.dessertName}</p>
                              </div>
                            ))}
                        </div>
                    )}
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: COMIDAS ANTERIORES */}
      {/* ===================================================================== */}
      {tab === 'history' && (
        <div className="space-y-6">
          <SurfaceCard padding="sm" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-ink-muted" />
                <FieldInput
                  type="search"
                  enterKeyHint="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Buscar una comida anterior (ej. lentejas, tortilla...)"
                  aria-label="Buscar una comida anterior"
                  className="pl-11"
                />
              </div>
              <Button variant="primary" onClick={() => setShowManualMealModal(true)}>
                <Plus className="h-4 w-4" />
                <span>Anotar comida</span>
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'todas', label: 'Todas' },
                    { id: 'ayer', label: 'Ayer' },
                    { id: 'semana', label: 'Última semana' },
                    { id: 'mes', label: 'Último mes' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setHistoryPeriod(p.id)}
                    aria-pressed={historyPeriod === p.id}
                    className={`min-h-[42px] rounded-xl px-3.5 text-sm font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                      historyPeriod === p.id
                        ? 'bg-navy text-white'
                        : 'bg-surface-muted text-ink-secondary hover:bg-brand-soft hover:text-brand-ink'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="text-sm text-ink-muted">
                Evitamos repetir platos durante{' '}
                <strong className="text-navy tabular-nums">{household.repeatIntervalDays} días</strong>
              </p>
            </div>
          </SurfaceCard>

          {filteredHistory.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="Todavía no hay comidas registradas en este periodo"
              description="Cuando marques una receta como «Ya he preparado esta comida» o anotes una comida aquí, la recordaremos para variar tus menús."
              actions={
                <Button variant="tonal" onClick={() => setShowManualMealModal(true)}>
                  <Plus className="h-4 w-4" />
                  <span>Anotar primera comida</span>
                </Button>
              }
            />
          ) : (
            <SurfaceCard padding="none" className="divide-y divide-line-subtle overflow-hidden">
              {filteredHistory.map((m) => (
                <div
                  key={m.id}
                  className="p-4 sm:p-5 flex items-center justify-between gap-3.5 hover:bg-surface-hover/50 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-line bg-cream">
                      <Image
                        src={getRecipeImagePath(m.imageCategory, m.dishName, m.mealType)}
                        alt={m.dishName}
                        fill
                        sizes="56px"
                        referrerPolicy="no-referrer"
                        className="object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-brand tabular-nums">
                        {formatSpanishDate(m.mealDate)} ·{' '}
                        {m.mealType === 'comida'
                          ? 'Comida'
                          : m.mealType === 'cena'
                            ? 'Cena'
                            : 'Desayuno'}{' '}
                        · {m.servings} personas
                      </p>
                      <h3 className="font-display text-lg font-bold text-navy mt-0.5 break-words">
                        {m.dishName}
                      </h3>
                      {m.mainIngredients.length > 0 && (
                        <p className="text-sm text-ink-muted mt-0.5 line-clamp-2">
                          Ingredientes principales: {m.mainIngredients.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteMealRecord(household.id, m.id).catch(() => {
                        onNotify('No se pudo borrar esta comida ahora mismo.');
                      });
                    }}
                    aria-label={`Borrar ${m.dishName}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-danger-soft hover:text-danger transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                </div>
              ))}
            </SurfaceCard>
          )}
        </div>
      )}

      {/* Modal: Confirm Cooked & Deduct Ingredients */}
      <ModalShell
        open={Boolean(cookingRecipe)}
        onClose={() => setCookingRecipe(null)}
        title="Confirmar comida preparada"
        subtitle={cookingRecipe?.dishName}
        maxWidth="max-w-lg"
      >
        {cookingRecipe && (
          <div className="space-y-5">
            <p className="text-sm text-ink-secondary leading-relaxed">
              Comprueba cuánto has gastado de tu casa para descontarlo del inventario (pon 0 si no quieres descontar algún producto):
            </p>

            {deductionDraft.length === 0 ? (
              <p className="rounded-xl bg-surface-subtle border border-line-subtle p-4 text-sm text-ink-muted">
                Esta comida se guardará en tu historial de «Comidas anteriores».
              </p>
            ) : (
              <div className="space-y-3">
                {deductionDraft.map((d, idx) => (
                  <div
                    key={d.itemId}
                    className="flex items-center justify-between gap-3 rounded-xl bg-surface-subtle border border-line p-3.5"
                  >
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-ink truncate">{d.name}</p>
                      <p className="text-xs text-ink-muted tabular-nums">
                        Tienes ahora: {d.currentQty} {d.unit}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-ink-muted">Gastado:</span>
                      <FieldInput
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={d.currentQty}
                        step="any"
                        aria-label={`Cantidad gastada de ${d.name}`}
                        value={d.deductQty}
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          const val = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
                          setDeductionDraft((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, deductQty: val } : item))
                          );
                        }}
                        className="w-20 min-h-[44px] px-2.5 text-center font-bold tabular-nums bg-surface"
                      />
                      <span className="text-xs text-ink-muted w-14 truncate">{d.unit}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-line-subtle flex items-center justify-end gap-3">
              <Button variant="secondary" onClick={() => setCookingRecipe(null)}>
                Cancelar
              </Button>
              <Button variant="primary" disabled={savingCook} onClick={handleConfirmCooked}>
                {savingCook ? 'Guardando...' : 'Confirmar y actualizar despensa'}
              </Button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Modal: Add Manual Weekly Plan Entry */}
      <ModalShell
        open={showAddPlanModal}
        onClose={() => setShowAddPlanModal(false)}
        title="Añadir plato a la semana"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveManualPlan} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Día</FieldLabel>
              <FieldSelect
                value={manualPlanDay}
                onChange={(e) => setManualPlanDay(e.target.value as DayOfWeek)}
              >
                {DAYS_OF_WEEK.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </FieldSelect>
            </div>
            <div>
              <FieldLabel>Momento</FieldLabel>
              <FieldSelect
                value={manualPlanSlot}
                onChange={(e) => setManualPlanSlot(e.target.value as MealSlot)}
              >
                <option value="comida">Comida</option>
                <option value="cena">Cena</option>
                <option value="desayuno">Desayuno</option>
              </FieldSelect>
            </div>
          </div>
          <div>
            <FieldLabel>Nombre del plato *</FieldLabel>
            <FieldInput
              type="text"
              required
              maxLength={120}
              value={manualPlanDish}
              onChange={(e) => setManualPlanDish(e.target.value)}
              placeholder="Ej: Cocido madrileño, Tortilla francesa..."
            />
          </div>
          <div>
            <FieldLabel>
              Ingredientes que faltan (separados por comas, opcional)
            </FieldLabel>
            <FieldInput
              type="text"
              value={manualPlanMissing}
              onChange={(e) => setManualPlanMissing(e.target.value)}
              placeholder="Ej: Garbanzos, morcillo, repollo"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setShowAddPlanModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={savingPlan}>
              Guardar
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Record Past Meal Manually */}
      <ModalShell
        open={showManualMealModal}
        onClose={() => setShowManualMealModal(false)}
        title="Anotar una comida preparada"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveManualMeal} className="space-y-4">
          <div>
            <FieldLabel>¿Qué preparaste? *</FieldLabel>
            <FieldInput
              type="text"
              required
              maxLength={120}
              value={manualMealName}
              onChange={(e) => setManualMealName(e.target.value)}
              placeholder="Ej: Lentejas con verduras"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Fecha</FieldLabel>
              <FieldInput
                type="date"
                required
                value={manualMealDate}
                onChange={(e) => setManualMealDate(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel>Momento</FieldLabel>
              <FieldSelect
                value={manualMealType}
                onChange={(e) => setManualMealType(e.target.value as MealSlot)}
              >
                <option value="comida">Comida</option>
                <option value="cena">Cena</option>
                <option value="desayuno">Desayuno</option>
              </FieldSelect>
            </div>
          </div>
          <div>
            <FieldLabel>Ingredientes principales (opcional)</FieldLabel>
            <FieldInput
              type="text"
              value={manualMealIngredients}
              onChange={(e) => setManualMealIngredients(e.target.value)}
              placeholder="Ej: Lentejas, zanahoria, patata"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setShowManualMealModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Guardar
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
