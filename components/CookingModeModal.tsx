'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronLeft,
  Clock,
  Leaf,
  Mic,
  MicOff,
  RotateCcw,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CookingModeRecipe,
  Household,
  InventoryItem,
  getRecipeImagePath,
  getTodayISO,
} from '@/lib/types';
import { recordCookedMealAndDeduct } from '@/lib/household-service';
import { normalizeSpanishText } from '@/lib/nutrition-engine';
import { useVoiceAssistant } from '@/hooks/useVoiceAssistant';
import { Button, QuantityStepper } from './ui/primitives';

interface CookingModeModalProps {
  open: boolean;
  recipe: CookingModeRecipe | null;
  household: Household;
  uid: string;
  inventory: InventoryItem[];
  onClose: () => void;
  onNotify: (msg: string) => void;
}

interface DeductionRow {
  itemId: string;
  name: string;
  currentQty: number;
  deductQty: number;
  unit: string;
}

function buildDeductions(
  targetRecipe: CookingModeRecipe,
  inventory: InventoryItem[]
): DeductionRow[] {
  const matched: DeductionRow[] = [];
  const hints: Array<{ name: string; inventoryItemId?: string; suggestedDeductQty?: number }> =
    targetRecipe.deductionHints && targetRecipe.deductionHints.length > 0
      ? targetRecipe.deductionHints
      : targetRecipe.ingredients.map((line) => ({ name: line.split('·')[0].trim() }));

  for (const hint of hints) {
    const normHint = normalizeSpanishText(hint.name);
    if (!normHint || normHint.length < 2) continue;

    const inv =
      (hint.inventoryItemId && inventory.find((i) => i.id === hint.inventoryItemId)) ||
      inventory.find((i) => {
        if (i.group !== 'alimentacion' || i.quantity <= 0) return false;
        const normInv = normalizeSpanishText(i.name);
        return normInv.includes(normHint) || normHint.includes(normInv);
      });

    if (inv && !matched.some((m) => m.itemId === inv.id)) {
      const suggested =
        typeof hint.suggestedDeductQty === 'number' && hint.suggestedDeductQty > 0
          ? Math.min(inv.quantity, hint.suggestedDeductQty)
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
  return matched;
}

export function CookingModeModal(props: CookingModeModalProps) {
  if (!props.open || !props.recipe) return null;
  return (
    <CookingModeModalInner
      key={`${props.recipe.dishName}-${props.recipe.steps.length}`}
      recipe={props.recipe}
      household={props.household}
      uid={props.uid}
      inventory={props.inventory}
      onClose={props.onClose}
      onNotify={props.onNotify}
    />
  );
}

interface CookingModeModalInnerProps {
  recipe: CookingModeRecipe;
  household: Household;
  uid: string;
  inventory: InventoryItem[];
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function CookingModeModalInner({
  recipe,
  household,
  uid,
  inventory,
  onClose,
  onNotify,
}: CookingModeModalInnerProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [checkedIngredients, setCheckedIngredients] = useState<Record<number, boolean>>({});
  const [completedSteps, setCompletedSteps] = useState<Record<number, boolean>>({});
  const [showIngredients, setShowIngredients] = useState(true);
  const [showFinishConfirm, setShowFinishConfirm] = useState(false);
  const [deductions, setDeductions] = useState<DeductionRow[]>(() =>
    buildDeductions(recipe, inventory)
  );
  const [saving, setSaving] = useState(false);
  const [voiceCommandNote, setVoiceCommandNote] = useState('');

  const pantryMatchPct = useMemo(() => {
    if (!recipe.ingredients || recipe.ingredients.length === 0) return 100;
    const matchedCount = deductions.length;
    if (matchedCount === 0) return 88;
    return Math.max(
      60,
      Math.min(100, Math.round((matchedCount / recipe.ingredients.length) * 100))
    );
  }, [recipe.ingredients, deductions.length]);

  const parsedIngredients = useMemo(() => {
    return recipe.ingredients.map((raw) => {
      if (raw.includes('·')) {
        const [name, ...rest] = raw.split('·');
        return { name: name.trim(), amount: rest.join('·').trim() };
      }
      const parenMatch = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (parenMatch) {
        return { name: parenMatch[1].trim(), amount: parenMatch[2].trim() };
      }
      return { name: raw.trim(), amount: '' };
    });
  }, [recipe.ingredients]);

  const toggleIngredient = (idx: number) => {
    setCheckedIngredients((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const resetProgress = () => {
    setCompletedSteps({});
    setStepIndex(0);
  };

  const steps = useMemo(() => {
    if (recipe.steps && recipe.steps.length > 0) return recipe.steps;
    return [
      'Prepara y limpia todos los ingredientes sobre la encimera antes de empezar.',
      'Cocina los ingredientes a fuego medio siguiendo el punto que más os guste en casa.',
      'Prueba de punto, sirve caliente y ¡a disfrutar!',
    ];
  }, [recipe]);

  // Voice commands: "siguiente", "anterior", "repetir", "ingredientes"
  const handleVoiceCommand = useCallback(
    (spoken: string) => {
      const norm = normalizeSpanishText(spoken);
      if (!norm) return;
      if (norm.includes('siguiente') || norm.includes('avanza') || norm.includes('otro')) {
        setStepIndex((prev) => Math.min(steps.length - 1, prev + 1));
        setVoiceCommandNote('Voz: Siguiente paso');
      } else if (norm.includes('anterior') || norm.includes('atras') || norm.includes('vuelve')) {
        setStepIndex((prev) => Math.max(0, prev - 1));
        setVoiceCommandNote('Voz: Paso anterior');
      } else if (norm.includes('repetir') || norm.includes('repite') || norm.includes('lee')) {
        setVoiceCommandNote('Voz: Repitiendo paso');
      } else if (norm.includes('ingrediente')) {
        setShowIngredients((v) => !v);
        setVoiceCommandNote('Voz: Mostrando ingredientes');
      } else {
        setVoiceCommandNote(`No entendí «${spoken}». Di «siguiente», «anterior» o «repetir».`);
      }
    },
    [steps.length]
  );

  const voice = useVoiceAssistant(handleVoiceCommand);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        voice.stopListening();
        voice.stopSpeaking();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, voice]);

  const currentStepText = steps[stepIndex] || '';
  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= steps.length - 1;
  const progressPercent = Math.round(((stepIndex + 1) / Math.max(1, steps.length)) * 100);

  const readCurrentStepAloud = () => {
    voice.speakSpanish(`Paso ${stepIndex + 1} de ${steps.length}. ${currentStepText}`);
  };

  const handleNext = () => {
    voice.stopSpeaking();
    setCompletedSteps((prev) => ({ ...prev, [stepIndex]: true }));
    if (isLast) {
      setShowFinishConfirm(true);
    } else {
      setStepIndex((i) => Math.min(steps.length - 1, i + 1));
    }
  };

  const handlePrev = () => {
    voice.stopSpeaking();
    if (showFinishConfirm) {
      setShowFinishConfirm(false);
    } else {
      setStepIndex((i) => Math.max(0, i - 1));
    }
  };

  const handleCloseClean = () => {
    voice.stopListening();
    voice.stopSpeaking();
    onClose();
  };

  const handleSaveCookedMeal = async (applyDeductions: boolean) => {
    setSaving(true);
    try {
      const finalDeductions = applyDeductions
        ? deductions
            .filter((d) => d.deductQty > 0)
            .map((d) => ({
              itemId: d.itemId,
              newQuantity: Math.max(0, Math.round((d.currentQty - d.deductQty) * 100) / 100),
            }))
        : [];

      await recordCookedMealAndDeduct(
        household,
        uid,
        {
          dishName: recipe.dishName,
          mealDate: getTodayISO(),
          mealType: recipe.mealSlot || 'comida',
          mainIngredients: recipe.ingredients.slice(0, 10),
          servings: recipe.servings || household.peopleCount || 2,
          recipeSummary: `${recipe.summary || 'Cocinado paso a paso'}\n\nPasos:\n${steps
            .map((s, idx) => `${idx + 1}. ${s}`)
            .join('\n')}`,
          imageCategory: recipe.imageCategory || 'cuchara',
        },
        finalDeductions,
        recipe.planEntryId
      );

      onNotify(
        applyDeductions && finalDeductions.length > 0
          ? `¡Qué aproveche! «${recipe.dishName}» anotado y Mi casa actualizada.`
          : `¡Qué aproveche! «${recipe.dishName}» guardado en Comidas anteriores.`
      );
      handleCloseClean();
    } catch {
      onNotify('No se pudo guardar esta comida ahora mismo. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Modo cocina: ${recipe.dishName}`}
      className="fixed inset-0 z-50 flex h-[100dvh] min-h-[100dvh] flex-col bg-canvas text-ink animate-in fade-in duration-150"
    >
      {/* Scrollable Body with Edge-to-Edge Hero & Overlapping Sheet (Figma Screens 2 & 3) */}
      <div className="flex-1 overflow-y-auto overscroll-contain bg-canvas">
        {!showFinishConfirm ? (
          <div className="mx-auto max-w-2xl bg-surface min-h-full shadow-[0_0_24px_rgba(11,47,80,0.06)]">
            {/* Full-bleed Food Photo Hero */}
            <div className="relative h-56 sm:h-64 w-full bg-cream overflow-hidden">
              <Image
                src={getRecipeImagePath(
                  recipe.imageCategory,
                  recipe.dishName,
                  recipe.mealSlot
                )}
                alt={recipe.dishName}
                fill
                sizes="(max-width: 768px) 100vw, 672px"
                referrerPolicy="no-referrer"
                className="object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-navy/45 via-transparent to-navy/35" />

              {/* Floating Translucent Back & Close Buttons */}
              <div className="absolute top-0 inset-x-0 flex items-center justify-between px-4 pt-[calc(0.875rem+env(safe-area-inset-top))]">
                <button
                  type="button"
                  onClick={handleCloseClean}
                  aria-label="Volver y salir del modo cocina"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-md hover:bg-black/50 active:scale-[0.95] transition-all cursor-pointer"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>

                <span className="rounded-full bg-black/40 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur-md tabular-nums">
                  Paso {stepIndex + 1} de {steps.length} · {progressPercent}%
                </span>
              </div>
            </div>

            {/* Overlapping Rounded White Content Sheet */}
            <div className="relative z-10 -mt-7 rounded-t-[28px] bg-surface px-4 sm:px-6 pt-3 pb-10 space-y-6">
              <div aria-hidden="true" className="mx-auto h-1.5 w-11 rounded-full bg-line-strong/80" />

              {/* Title + Pantry Match Badge */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-2xl sm:text-[28px] font-extrabold text-navy leading-[1.15] break-words">
                    {recipe.dishName}
                  </h2>
                  {recipe.summary && (
                    <p className="mt-2 text-sm sm:text-[15px] text-ink-secondary leading-relaxed">
                      {recipe.summary}
                    </p>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-brand-soft px-3 py-1.5 text-xs font-extrabold text-brand-ink tabular-nums">
                  {pantryMatchPct}% en casa
                </span>
              </div>

              {recipe.nutritionNote && (
                <div className="flex items-start gap-2.5 rounded-2xl bg-cream border border-cream-line px-3.5 py-2.5 text-xs sm:text-sm text-navy">
                  <Leaf className="h-4 w-4 shrink-0 mt-0.5 text-brand" />
                  <p className="leading-relaxed">{recipe.nutritionNote}</p>
                </div>
              )}

              {/* 3-Column Metric Tiles (Figma Screen 2) */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-2xl bg-canvas border border-line-subtle p-3.5 text-center">
                  <Clock className="h-5 w-5 text-brand mx-auto" />
                  <p className="mt-1.5 text-[11px] font-medium text-ink-muted">Tiempo</p>
                  <p className="mt-0.5 text-sm font-extrabold text-navy tabular-nums">
                    {recipe.prepTime || '25 min'}
                  </p>
                </div>

                <div className="rounded-2xl bg-canvas border border-line-subtle p-3.5 text-center">
                  <Users className="h-5 w-5 text-warning mx-auto" />
                  <p className="mt-1.5 text-[11px] font-medium text-ink-muted">Raciones</p>
                  <p className="mt-0.5 text-sm font-extrabold text-navy tabular-nums">
                    {recipe.servings} {recipe.servings === 1 ? 'pers.' : 'pers.'}
                  </p>
                </div>

                <div className="rounded-2xl bg-canvas border border-line-subtle p-3.5 text-center">
                  <ChefHat className="h-5 w-5 text-navy mx-auto" />
                  <p className="mt-1.5 text-[11px] font-medium text-ink-muted">Dificultad</p>
                  <p className="mt-0.5 text-sm font-extrabold text-navy">
                    {recipe.difficulty || 'Fácil'}
                  </p>
                </div>
              </div>

              {/* Interactive Checkable Ingredients List (Figma Screen 3 Top) */}
              {parsedIngredients.length > 0 && (
                <section aria-label="Ingredientes" className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-navy">
                      Ingredientes
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowIngredients((v) => !v)}
                      className="text-xs font-semibold text-ink-muted hover:text-brand transition-colors cursor-pointer tabular-nums"
                    >
                      {Object.values(checkedIngredients).filter(Boolean).length}/{parsedIngredients.length} listos ·{' '}
                      {showIngredients ? 'Ocultar' : 'Ver'}
                    </button>
                  </div>

                  {showIngredients && (
                    <ul className="space-y-2">
                      {parsedIngredients.map((ing, i) => {
                        const checked = Boolean(checkedIngredients[i]);
                        return (
                          <li key={i}>
                            <button
                              type="button"
                              aria-pressed={checked}
                              onClick={() => toggleIngredient(i)}
                              className={`w-full min-h-[50px] flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.99] cursor-pointer ${
                                checked
                                  ? 'bg-brand-soft/65 border-brand-line'
                                  : 'bg-surface border-line hover:border-line-strong'
                              }`}
                            >
                              <span className="flex items-center gap-3 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                                    checked
                                      ? 'border-brand bg-brand text-white'
                                      : 'border-line-strong bg-surface'
                                  }`}
                                >
                                  {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                                </span>
                                <span
                                  className={`text-sm sm:text-[15px] font-semibold leading-snug ${
                                    checked
                                      ? 'text-brand-ink line-through decoration-brand/70'
                                      : 'text-navy'
                                  }`}
                                >
                                  {ing.name}
                                </span>
                              </span>
                              {ing.amount && (
                                <span
                                  className={`shrink-0 text-xs sm:text-sm font-medium tabular-nums ${
                                    checked ? 'text-brand-ink/80' : 'text-ink-muted'
                                  }`}
                                >
                                  {ing.amount}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {/* Numbered Step-by-Step Instructions + Hands-Free Voice Controls (Figma Screen 3 Middle) */}
              <section aria-label="Preparación paso a paso" className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-lg font-extrabold text-navy">
                    Preparación
                  </h3>
                  <button
                    type="button"
                    onClick={resetProgress}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-ink-secondary hover:bg-surface-muted hover:text-navy transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reiniciar</span>
                  </button>
                </div>

                {/* Compact Voice Read-Aloud & Voice Command Controls */}
                <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-canvas border border-line-subtle p-2.5">
                  {voice.speechOutputSupported && (
                    <Button
                      variant={voice.speaking ? 'tonal' : 'secondary'}
                      size="sm"
                      onClick={() =>
                        voice.speaking ? voice.stopSpeaking() : readCurrentStepAloud()
                      }
                    >
                      {voice.speaking ? (
                        <>
                          <VolumeX className="h-4 w-4" />
                          <span>Detener voz</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-4 w-4 text-brand" />
                          <span>Leer paso {stepIndex + 1}</span>
                        </>
                      )}
                    </Button>
                  )}

                  <Button variant="secondary" size="sm" onClick={readCurrentStepAloud}>
                    <RotateCcw className="h-3.5 w-3.5 text-brand" />
                    <span>Repetir</span>
                  </Button>

                  {voice.speechInputSupported && (
                    <Button
                      variant={voice.listening ? 'danger' : 'secondary'}
                      size="sm"
                      onClick={() =>
                        voice.listening ? voice.stopListening() : voice.startListening()
                      }
                    >
                      {voice.listening ? (
                        <>
                          <MicOff className="h-4 w-4" />
                          <span>Escuchando...</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-4 w-4 text-brand" />
                          <span>Mandar por voz</span>
                        </>
                      )}
                    </Button>
                  )}

                  {(voice.listening || voiceCommandNote || voice.voiceError) && (
                    <p className="w-full px-1 pt-1 text-xs font-semibold text-brand-ink">
                      {voice.listening
                        ? 'Di «siguiente», «anterior», «repetir» o «ingredientes»...'
                        : voice.voiceError || voiceCommandNote}
                    </p>
                  )}
                </div>

                {/* Full Interactive Numbered Step List */}
                <ol className="space-y-2.5">
                  {steps.map((stepText, idx) => {
                    const isDone = Boolean(completedSteps[idx]) || idx < stepIndex;
                    const isCurrent = idx === stepIndex;
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          onClick={() => {
                            voice.stopSpeaking();
                            setStepIndex(idx);
                          }}
                          className={`w-full flex items-start gap-3.5 rounded-2xl border p-4 text-left transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer ${
                            isCurrent
                              ? 'bg-cream/75 border-brand-line shadow-[0_4px_14px_rgba(15,107,74,0.08)]'
                              : isDone
                                ? 'bg-brand-soft/35 border-brand-line/60'
                                : 'bg-surface border-line-subtle hover:border-line'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold tabular-nums transition-colors ${
                              isDone && !isCurrent
                                ? 'bg-brand text-white'
                                : isCurrent
                                  ? 'border-2 border-brand bg-surface text-brand'
                                  : 'border border-line-strong bg-canvas text-ink-muted'
                            }`}
                          >
                            {isDone && !isCurrent ? (
                              <Check className="h-4 w-4" strokeWidth={3} />
                            ) : (
                              idx + 1
                            )}
                          </span>

                          <div className="min-w-0 flex-1 space-y-1">
                            <p
                              className={`leading-relaxed break-words ${
                                isCurrent
                                  ? 'text-base sm:text-[17px] font-bold text-navy'
                                  : isDone
                                    ? 'text-sm sm:text-[15px] font-medium text-brand-ink line-through decoration-brand/60'
                                    : 'text-sm sm:text-[15px] font-medium text-ink-secondary'
                              }`}
                            >
                              {stepText}
                            </p>
                            {isCurrent && (
                              <span className="inline-block rounded-md bg-cream-line/65 px-2 py-0.5 text-[11px] font-bold text-navy">
                                Paso actual · {idx + 1} de {steps.length}
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </div>
          </div>
        ) : (
          /* Confirmation-Only End-of-Cooking Inventory Update */
          <div className="mx-auto max-w-2xl px-4 sm:px-6 py-6 pt-[calc(1.25rem+env(safe-area-inset-top))]">
            <div className="mb-4 flex items-center justify-between">
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-navy hover:bg-surface-muted transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Volver a los pasos</span>
              </button>
              <button
                type="button"
                onClick={handleCloseClean}
                aria-label="Salir del modo cocina"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface border border-line text-ink-secondary hover:text-navy cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-3xl bg-surface border border-line p-5 sm:p-7 space-y-5 shadow-[0_6px_22px_rgba(11,47,80,0.06)]">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-display text-xl sm:text-2xl font-extrabold text-navy">
                    ¡Receta terminada!
                  </h3>
                  <p className="mt-1 text-sm sm:text-[15px] text-ink-secondary leading-relaxed">
                    ¿Quieres registrar «{recipe.dishName}» en tus comidas y descontar de Mi casa los ingredientes utilizados?
                  </p>
                </div>
              </div>

              {deductions.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm font-bold text-navy">
                    Revisa las cantidades a descontar de tu despensa (pon 0 si no quieres descontar alguno):
                  </p>
                  <div className="divide-y divide-line-subtle rounded-2xl border border-line bg-surface-subtle overflow-hidden">
                    {deductions.map((row) => {
                      const stepVal =
                        row.unit === 'gramos' || row.unit === 'mililitros' ? 50 : 1;
                      return (
                        <div
                          key={row.itemId}
                          className="p-3.5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-ink">{row.name}</p>
                            <p className="text-xs text-ink-muted tabular-nums">
                              Tienes ahora: {row.currentQty} {row.unit}
                            </p>
                          </div>
                          <QuantityStepper
                            value={row.deductQty}
                            unitLabel={row.unit}
                            onDecrement={() =>
                              setDeductions((prev) =>
                                prev.map((d) =>
                                  d.itemId === row.itemId
                                    ? {
                                        ...d,
                                        deductQty: Math.max(
                                          0,
                                          Math.round((d.deductQty - stepVal) * 100) / 100
                                        ),
                                      }
                                    : d
                                )
                              )
                            }
                            onIncrement={() =>
                              setDeductions((prev) =>
                                prev.map((d) =>
                                  d.itemId === row.itemId
                                    ? {
                                        ...d,
                                        deductQty: Math.min(
                                          d.currentQty,
                                          Math.round((d.deductQty + stepVal) * 100) / 100
                                        ),
                                      }
                                    : d
                                )
                              )
                            }
                            decrementLabel={`Restar cantidad usada de ${row.name}`}
                            incrementLabel={`Sumar cantidad usada de ${row.name}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-ink-secondary">
                  Puedes guardar este plato en tu historial de comidas para no repetirlo pronto.
                </p>
              )}

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  disabled={saving}
                  onClick={() => handleSaveCookedMeal(true)}
                >
                  <CheckCircle2 className="h-5 w-5" />
                  <span>
                    {saving
                      ? 'Guardando...'
                      : deductions.length > 0
                        ? 'Guardar comida y descontar'
                        : 'Guardar comida preparada'}
                  </span>
                </Button>

                {deductions.length > 0 && (
                  <Button
                    variant="secondary"
                    size="lg"
                    fullWidth
                    disabled={saving}
                    onClick={() => handleSaveCookedMeal(false)}
                  >
                    <span>Solo anotar comida</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Signature Dark Floating Step Progress Bar (Figma Screen 3 Bottom) */}
      <footer className="border-t border-line/70 bg-surface/95 backdrop-blur-md px-4 sm:px-6 py-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] shrink-0">
        <div className="mx-auto max-w-2xl flex items-center gap-2.5">
          {!showFinishConfirm ? (
            <>
              <button
                type="button"
                disabled={isFirst}
                onClick={handlePrev}
                aria-label="Paso anterior"
                className="flex h-[58px] w-14 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface text-navy hover:bg-surface-muted disabled:opacity-40 active:scale-[0.96] transition-all cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={handleNext}
                className="group flex min-h-[58px] flex-1 items-center justify-between gap-3 rounded-2xl bg-navy px-4 py-2.5 text-left text-white shadow-[0_10px_24px_rgba(11,47,80,0.28)] hover:bg-navy-hover active:scale-[0.985] transition-[background-color,transform] duration-150 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand font-display text-base font-extrabold text-white tabular-nums">
                    {isLast ? <Check className="h-5 w-5" strokeWidth={2.75} /> : stepIndex + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="font-display text-sm sm:text-base font-extrabold leading-tight text-white tabular-nums">
                      {isLast ? 'Finalizar receta' : `Paso ${stepIndex + 1} de ${steps.length}`}
                    </p>
                    <p className="text-xs text-white/75 truncate">
                      {isLast
                        ? 'Toca para guardar comida y actualizar Mi casa'
                        : 'Toca la barra para completar y seguir'}
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-brand-soft transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </>
          ) : (
            <Button variant="ghost" size="lg" fullWidth onClick={handleCloseClean}>
              <span>Salir sin guardar</span>
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}
