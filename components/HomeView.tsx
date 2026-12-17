'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { motion } from 'motion/react';
import {
  Plus,
  Refrigerator,
  ShoppingCart,
  MapPin,
  Clock,
  CalendarDays,
  ChevronRight,
  RefreshCw,
  Camera,
  ChefHat,
  ArrowRight,
  ReceiptText,
  Sparkles,
  Flame,
} from 'lucide-react';
import {
  CookingMealIntent,
  CookingModeRecipe,
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  PurchaseHistory,
  ShoppingItem,
  WeeklyMealPlan,
  getExpiryStatus,
  getRecipeImagePath,
  getStockStatus,
  DAYS_OF_WEEK,
} from '@/lib/types';
import { syncLowStockToShoppingList } from '@/lib/household-service';
import { resolveItemExpiry } from '@/lib/shelf-life';
import { getFoodIconImage } from '@/lib/food-icon';
import type { VisionModalMode } from './VisionCaptureModal';
import { TomatitoRecommendations } from './TomatitoRecommendations';
import { TomatitoAvatar } from './TomatitoAvatar';
import {
  AnimatedCounter,
  FreshnessScoreRing,
  TiltActionTile,
} from './MotionPrimitives';
import { Button, SurfaceCard } from './ui/primitives';

const Kitchen3DShowcase = dynamic(
  () => import('./Kitchen3DShowcase').then((m) => m.Kitchen3DShowcase),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        className="w-full h-full flex items-center justify-center bg-cream"
      >
        <div className="h-24 w-24 rounded-full bg-cream-line/45 animate-pulse" />
      </div>
    ),
  }
);

export type AppSection = 'inicio' | 'casa' | 'comidas' | 'compra' | 'cerca' | 'ajustes' | 'casas';

interface HomeViewProps {
  household: Household;
  uid: string;
  memory: HouseholdMemory | null;
  inventory: InventoryItem[];
  meals: MealRecord[];
  shoppingList: ShoppingItem[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
  onNavigate: (section: AppSection, action?: string) => void;
  onOpenAssistant: (initialPrompt?: string) => void;
  onOpenVision?: (mode: VisionModalMode) => void;
  onOpenWhatToCook?: (defaultIntent?: CookingMealIntent) => void;
  onStartCooking?: (recipe: CookingModeRecipe) => void;
  onNotify: (msg: string) => void;
}

function getSpanishGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 13) return 'Buenos días';
  if (hour < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

export function HomeView({
  household,
  uid,
  memory,
  inventory,
  meals,
  shoppingList,
  weeklyPlan,
  purchaseHistory,
  onNavigate,
  onOpenAssistant,
  onOpenVision,
  onOpenWhatToCook,
  onStartCooking,
  onNotify,
}: HomeViewProps) {
  const [syncingMissing, setSyncingMissing] = useState(false);
  const [cookFilter, setCookFilter] = useState<'todo' | 'caduca' | 'comida' | 'cena' | 'rapido'>('todo');

  const availableItems = inventory.filter((i) => getStockStatus(i) === 'disponible');
  const lowStockItems = inventory.filter((i) => getStockStatus(i) === 'poco');
  const outOfStockItems = inventory.filter((i) => getStockStatus(i) === 'agotado');
  const pendingShoppingItems = shoppingList.filter((s) => !s.purchased);
  const pendingShoppingCount = pendingShoppingItems.length;

  const missingToSyncCount = useMemo(() => {
    return inventory.filter((item) => {
      if (item.quantity > 0 && item.quantity > item.minQuantity) return false;
      const alreadyPending = shoppingList.some(
        (s) =>
          !s.purchased &&
          (s.inventoryItemId === item.id ||
            s.name.trim().toLowerCase() === item.name.trim().toLowerCase())
      );
      return !alreadyPending;
    }).length;
  }, [inventory, shoppingList]);

  const expiringItems = useMemo(() => {
    return inventory
      .map((item) => {
        const resolved = resolveItemExpiry(item);
        return {
          item,
          expiry: getExpiryStatus({
            quantity: item.quantity,
            expiryDate: resolved.expiryDate,
            expiryType: resolved.expiryType,
          }),
        };
      })
      .filter(
        ({ expiry }) =>
          expiry.status === 'caducado' ||
          expiry.status === 'caducidad_proxima' ||
          expiry.status === 'consumo_preferente_pasado' ||
          expiry.status === 'consumo_preferente_proximo'
      )
      .sort((a, b) => (a.expiry.daysLeft ?? 99) - (b.expiry.daysLeft ?? 99));
  }, [inventory]);

  // Yuka-style live Kitchen Freshness & Readiness Score (0..100)
  const kitchenHealth = useMemo(() => {
    if (inventory.length === 0) {
      return {
        score: 100,
        label: 'Lista para empezar',
        hint: 'Añade tus primeros alimentos con una foto o un ticket.',
      };
    }
    const active = inventory.filter((i) => i.quantity > 0);
    const total = Math.max(1, active.length);
    const expiredCount = expiringItems.filter(
      (e) =>
        e.expiry.status === 'caducado' || e.expiry.status === 'consumo_preferente_pasado'
    ).length;
    const soonCount = expiringItems.length - expiredCount;

    const penalty =
      (expiredCount / total) * 58 +
      (soonCount / total) * 24 +
      (outOfStockItems.length / Math.max(1, inventory.length)) * 12;
    const score = Math.max(15, Math.min(100, Math.round(100 - penalty)));

    if (score >= 82) {
      return {
        score,
        label: 'Excelente',
        hint:
          soonCount > 0
            ? `${soonCount} ${soonCount === 1 ? 'alimento conviene' : 'alimentos convienen'} aprovechar pronto.`
            : 'Tu nevera y despensa están frescas y al día.',
      };
    }
    if (score >= 58) {
      return {
        score,
        label: 'Buena',
        hint: `Aprovecha ${expiringItems.length} ${
          expiringItems.length === 1 ? 'producto próximo' : 'productos próximos'
        } a vencer.`,
      };
    }
    return {
      score,
      label: 'Revisar hoy',
      hint: `${expiringItems.length} productos necesitan atención para no desperdiciar comida.`,
    };
  }, [inventory, expiringItems, outOfStockItems.length]);

  const upcomingMeals = useMemo(
    () => weeklyPlan.filter((m) => m.status !== 'cocinado').slice(0, 4),
    [weeklyPlan]
  );
  const nextMeal = upcomingMeals[0] || null;
  const greetingName = household.memberName ? `, ${household.memberName}` : '';

  // Proportional bar segments for Yuka-style freshness readout inside "Mi casa" tile
  const totalTracked = Math.max(1, inventory.length);
  const urgentCount = expiringItems.filter(
    (e) => e.expiry.status === 'caducado' || (e.expiry.daysLeft ?? 99) <= 2
  ).length;
  const warnCount = Math.max(0, expiringItems.length - urgentCount);
  const freshCount = Math.max(0, availableItems.length - expiringItems.length);
  const freshPct = Math.round((freshCount / totalTracked) * 100);
  const warnPct = Math.round((warnCount / totalTracked) * 100);
  const urgentPct = Math.round((urgentCount / totalTracked) * 100);

  // Figma-inspired "¿Qué puedo cocinar?" real pantry-matched feed items
  const cookFeedItems = useMemo(() => {
    const activeNames = inventory
      .filter((i) => i.quantity > 0)
      .map((i) => i.name.trim().toLowerCase());

    const computeMatchPct = (ingredients?: string[]): number => {
      if (!ingredients || ingredients.length === 0) {
        return activeNames.length > 0 ? 92 : 80;
      }
      const matched = ingredients.filter((ing) => {
        const lower = ing.toLowerCase();
        return activeNames.some((n) => lower.includes(n) || n.includes(lower.split('·')[0].trim()));
      }).length;
      return Math.max(55, Math.min(100, Math.round((matched / ingredients.length) * 100)));
    };

    type FeedCard = {
      id: string;
      title: string;
      matchPct: number;
      imageSrc: string;
      tagPrimary: string;
      tagSecondary: string;
      prepTime: string;
      metaRight: string;
      categories: Array<'todo' | 'caduca' | 'comida' | 'cena' | 'rapido'>;
      onOpen: () => void;
    };

    const items: FeedCard[] = [];

    // 1. Real upcoming planned meals from weeklyPlan
    upcomingMeals.forEach((meal) => {
      const dayLabel =
        DAYS_OF_WEEK.find((d) => d.id === meal.dayOfWeek)?.label || meal.dayOfWeek;
      const slotLabel =
        meal.slot === 'comida' ? 'Comida' : meal.slot === 'cena' ? 'Cena' : 'Desayuno';
      const prepMinutes = Number.parseInt(meal.prepTime || '25', 10) || 25;
      const cats: FeedCard['categories'] = ['todo'];
      if (meal.slot === 'comida') cats.push('comida');
      if (meal.slot === 'cena') cats.push('cena');
      if (prepMinutes <= 25) cats.push('rapido');
      if (
        expiringItems.some((e) =>
          (meal.ingredients || []).some((ing) =>
            ing.toLowerCase().includes(e.item.name.toLowerCase())
          )
        )
      ) {
        cats.push('caduca');
      }

      items.push({
        id: `plan-${meal.id}`,
        title: meal.dishName,
        matchPct: computeMatchPct(meal.ingredients),
        imageSrc: getRecipeImagePath(meal.imageCategory, meal.dishName, meal.slot),
        tagPrimary: `${dayLabel} · ${slotLabel}`,
        tagSecondary: 'En tu menú',
        prepTime: meal.prepTime || '25 min',
        metaRight: `${meal.servings || household.peopleCount || 2} rac.`,
        categories: cats,
        onOpen: () => {
          if (onStartCooking) {
            onStartCooking({
              dishName: meal.dishName,
              prepTime: meal.prepTime || '25 min',
              servings: meal.servings || household.peopleCount || 2,
              difficulty: 'Fácil',
              summary: `Plato planificado para ${dayLabel.toLowerCase()} (${slotLabel.toLowerCase()}).`,
              ingredients: meal.ingredients || [],
              steps: meal.steps || [],
              imageCategory: meal.imageCategory || 'cuchara',
              mealSlot: meal.slot,
              planEntryId: meal.id,
            });
          } else {
            onNavigate('comidas', 'week');
          }
        },
      });
    });

    // 2. Expiring-first smart rescue recipe cards directly from real inventory
    if (expiringItems.length > 0) {
      const topTwo = expiringItems.slice(0, 2).map((e) => e.item.name);
      const topThree = expiringItems.slice(0, 3).map((e) => e.item.name);
      items.push({
        id: 'rescue-expiring',
        title:
          topTwo.length >= 2
            ? `Receta de aprovechamiento con ${topTwo[0]} y ${topTwo[1]}`
            : `Aprovecha tu ${topTwo[0]} antes de que venza`,
        matchPct: 98,
        imageSrc: getRecipeImagePath('cuchara', topTwo.join(' '), 'comida'),
        tagPrimary: 'Aprovechar pronto',
        tagSecondary: 'Despensa',
        prepTime: '20 min',
        metaRight: `${expiringItems.length} por vencer`,
        categories: ['todo', 'caduca', 'comida', 'cena', 'rapido'],
        onOpen: () =>
          onOpenAssistant(
            `Prepárame una receta sencilla y paso a paso aprovechando estos alimentos próximos a caducar: ${topThree.join(', ')}.`
          ),
      });
    }

    // 3. Recent favorite cooked meals from household history
    const seenTitles = new Set(items.map((i) => i.title.toLowerCase()));
    meals.slice(0, 4).forEach((m) => {
      if (seenTitles.has(m.dishName.toLowerCase())) return;
      seenTitles.add(m.dishName.toLowerCase());
      const slot = m.mealType === 'cena' ? 'cena' : 'comida';
      const cats: FeedCard['categories'] = ['todo', slot];
      if (m.mealType === 'cena') cats.push('rapido');
      items.push({
        id: `meal-${m.id}`,
        title: m.dishName,
        matchPct: computeMatchPct(m.mainIngredients),
        imageSrc: getRecipeImagePath(m.imageCategory || 'cuchara', m.dishName, slot),
        tagPrimary: m.mealType === 'cena' ? 'Cena casera' : 'Comida casera',
        tagSecondary: 'Ya cocinada',
        prepTime: m.mealType === 'cena' ? '15 min' : '30 min',
        metaRight: `${m.servings || household.peopleCount || 2} rac.`,
        categories: cats,
        onOpen: () => {
          if (onStartCooking && m.mainIngredients && m.mainIngredients.length > 0) {
            onStartCooking({
              dishName: m.dishName,
              prepTime: m.mealType === 'cena' ? '15 min' : '30 min',
              servings: m.servings || household.peopleCount || 2,
              difficulty: 'Fácil',
              summary: m.recipeSummary || 'Receta habitual de tu historial familiar.',
              ingredients: m.mainIngredients,
              steps: [
                `Prepara y lava los ingredientes: ${m.mainIngredients.join(', ')}.`,
                `Cocina ${m.dishName} a fuego medio hasta que esté en su punto.`,
                'Prueba de sal, sirve caliente y disfruta en casa.',
              ],
              imageCategory: m.imageCategory || 'cuchara',
              mealSlot: slot,
            });
          } else {
            onOpenAssistant(`Dame la receta paso a paso para volver a preparar ${m.dishName} con lo que tengo en casa.`);
          }
        },
      });
    });

    // 4. Always guarantee helpful pantry-based suggestions (Comida, Cena rápida, Foto)
    const sampleAvailable = availableItems.slice(0, 3).map((i) => i.name);
    if (items.length < 4) {
      items.push({
        id: 'quick-dinner',
        title:
          sampleAvailable.length > 0
            ? `Cena ligera en 15 min con ${sampleAvailable[0]}`
            : 'Cena ligera y rápida con lo que tienes',
        matchPct: sampleAvailable.length > 0 ? 94 : 88,
        imageSrc: getRecipeImagePath('huevos', 'cena ligera', 'cena'),
        tagPrimary: 'Cena',
        tagSecondary: 'Rápida',
        prepTime: '15 min',
        metaRight: `${household.peopleCount || 2} rac.`,
        categories: ['todo', 'cena', 'rapido'],
        onOpen: () =>
          onOpenWhatToCook ? onOpenWhatToCook('cena') : onNavigate('comidas', 'today'),
      });
    }
    if (items.length < 4) {
      items.push({
        id: 'balanced-lunch',
        title:
          sampleAvailable.length >= 2
            ? `Comida casera con ${sampleAvailable[0]} y ${sampleAvailable[1]}`
            : 'Comida mediterránea equilibrada',
        matchPct: sampleAvailable.length >= 2 ? 95 : 86,
        imageSrc: getRecipeImagePath('cuchara', 'comida equilibrada', 'comida'),
        tagPrimary: 'Comida',
        tagSecondary: 'Equilibrada',
        prepTime: '25 min',
        metaRight: `${household.peopleCount || 2} rac.`,
        categories: ['todo', 'comida', 'rapido'],
        onOpen: () =>
          onOpenWhatToCook ? onOpenWhatToCook('comida') : onNavigate('comidas', 'today'),
      });
    }

    return items;
  }, [
    inventory,
    upcomingMeals,
    expiringItems,
    meals,
    availableItems,
    household.peopleCount,
    onStartCooking,
    onNavigate,
    onOpenAssistant,
    onOpenWhatToCook,
  ]);

  const filteredCookFeed = useMemo(() => {
    if (cookFilter === 'todo') return cookFeedItems.slice(0, 4);
    const matching = cookFeedItems.filter((item) => item.categories.includes(cookFilter));
    return (matching.length > 0 ? matching : cookFeedItems).slice(0, 4);
  }, [cookFeedItems, cookFilter]);

  const handleSyncMissing = async () => {
    setSyncingMissing(true);
    try {
      const { added, updated } = await syncLowStockToShoppingList(
        household,
        uid,
        inventory,
        shoppingList
      );
      if (added === 0 && updated === 0) {
        onNotify('Todo lo que falta en casa ya está en tu lista de la compra.');
      } else {
        onNotify(
          added === 1
            ? '1 producto añadido a tu lista de la compra.'
            : `${added} productos añadidos a tu lista de la compra.`
        );
      }
    } catch {
      onNotify('No se pudo actualizar la lista de la compra. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSyncingMissing(false);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* ===================================================================== */}
      {/* 1. COMPACT GREETING HEADER                                            */}
      {/* ===================================================================== */}
      <motion.header
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 360, damping: 30 }}
        className="flex items-end justify-between gap-3"
      >
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-brand truncate">
            {household.name} · {household.peopleCount}{' '}
            {household.peopleCount === 1 ? 'persona' : 'personas'}
          </p>
          <h1 className="font-display text-2xl sm:text-[2rem] font-extrabold tracking-tight text-navy leading-[1.12] mt-0.5">
            {getSpanishGreeting()}
            {greetingName}
          </h1>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => onNavigate('casa', 'add')}
          className="shrink-0"
        >
          <Plus className="h-4 w-4 text-brand" />
          <span className="hidden sm:inline">Añadir producto</span>
          <span className="sm:hidden">Añadir</span>
        </Button>
      </motion.header>

      {/* ===================================================================== */}
      {/* 2. YUKA-STYLE LIVE KITCHEN SCORE + 3D INTERACTIVE SHOWCASE & SCAN BAR */}
      {/* ===================================================================== */}
      <motion.section
        aria-label="Resumen visual y acceso por cámara"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 28, delay: 0.04 }}
        className="overflow-hidden rounded-3xl bg-cream border border-cream-line shadow-[0_6px_24px_rgba(11,47,80,0.06)]"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
          {/* Left: Live Score Gauge + Instant Scan/Photo Command Bar */}
          <div className="md:col-span-7 p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <FreshnessScoreRing
                score={kitchenHealth.score}
                label={kitchenHealth.label}
              />
              <p className="text-sm sm:text-[15px] text-ink-secondary leading-relaxed max-w-lg">
                {kitchenHealth.hint}
              </p>
            </div>

            {/* Yuka-style unmistakable primary camera bar + 2 instant capture shortcuts */}
            <div className="space-y-2.5">
              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={() =>
                  onOpenWhatToCook ? onOpenWhatToCook() : onNavigate('comidas', 'today')
                }
                className="justify-between px-5 shadow-[0_8px_22px_rgba(15,107,74,0.24)]"
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Camera className="h-5 w-5 shrink-0" />
                  <span className="truncate">Hacer foto · ¿Qué cocino hoy?</span>
                </span>
                <ArrowRight className="h-5 w-5 shrink-0" />
              </Button>

              {onOpenVision && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenVision('photo')}
                    className="flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-surface border border-cream-line px-3 text-xs sm:text-sm font-bold text-navy hover:border-brand hover:bg-brand-soft/40 active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 cursor-pointer"
                  >
                    <Plus className="h-4 w-4 text-brand shrink-0" />
                    <span className="truncate">Foto a la nevera</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenVision('ticket')}
                    className="flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-surface border border-cream-line px-3 text-xs sm:text-sm font-bold text-navy hover:border-brand hover:bg-brand-soft/40 active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 cursor-pointer"
                  >
                    <ReceiptText className="h-4 w-4 text-brand shrink-0" />
                    <span className="truncate">Leer ticket</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right: Interactive 3D Mediterranean Kitchen Bowl (Three.js PBR) */}
          <div className="relative md:col-span-5 h-[190px] sm:h-[220px] md:h-auto md:min-h-[248px] bg-cream border-t md:border-t-0 md:border-l border-cream-line/80 overflow-hidden">
            <Kitchen3DShowcase freshnessScore={kitchenHealth.score} />
            <div className="pointer-events-none absolute bottom-2.5 inset-x-3 flex items-center justify-center">
              <span className="rounded-xl bg-surface/92 border border-cream-line px-2.5 py-1 text-[11px] font-semibold text-navy/80 shadow-xs">
                Gira o toca tu cocina 3D
              </span>
            </div>
          </div>
        </div>
      </motion.section>

      {/* ===================================================================== */}
      {/* 3. THE INTUITIVE 2×2 FOOD-APP HUB (Yuka / Rice Clarity in 1 Second)   */}
      {/* ===================================================================== */}
      <section aria-label="¿Qué quieres hacer ahora?" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy">
            ¿Qué quieres hacer ahora?
          </h2>
          {missingToSyncCount > 0 && (
            <button
              type="button"
              disabled={syncingMissing}
              onClick={handleSyncMissing}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-brand-soft border border-brand-line px-3 text-xs sm:text-sm font-bold text-brand-ink hover:bg-brand-soft-hover active:scale-[0.97] transition-[background-color,transform] duration-150 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${syncingMissing ? 'animate-spin' : ''}`}
              />
              <span>Pasar {missingToSyncCount} a compra</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
          {/* TILE 1: ¿QUÉ COCINO HOY? (Forest Green Editorial Action Card) */}
          <TiltActionTile
            delay={0.05}
            ariaLabel="¿Qué cocino hoy? Ver ideas de recetas"
            onClick={() =>
              onOpenWhatToCook ? onOpenWhatToCook() : onNavigate('comidas', 'today')
            }
            className="group relative overflow-hidden rounded-3xl bg-brand text-white p-4 sm:p-5 min-h-[178px] sm:min-h-[205px] flex flex-col justify-between shadow-[0_8px_24px_rgba(15,107,74,0.22)] border border-brand-hover"
          >
            {/* Subtle culinary background photo accent */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-4 -bottom-4 h-28 w-28 sm:h-36 sm:w-36 rounded-full overflow-hidden opacity-28 ring-4 ring-white/15 transition-transform duration-300 group-hover:scale-105"
            >
              <Image
                src="/images/recipe-verduras.jpg"
                alt=""
                fill
                sizes="144px"
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </div>

            <div className="relative flex items-start justify-between gap-2">
              <div className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-white/18 text-white">
                <ChefHat className="h-6 w-6" />
              </div>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-transform duration-200 group-hover:translate-x-0.5">
                <ChevronRight className="h-4 w-4" />
              </span>
            </div>

            <div className="relative space-y-1 pt-3">
              <p className="font-display text-lg sm:text-xl font-extrabold leading-tight">
                ¿Qué cocino hoy?
              </p>
              <p className="text-xs sm:text-sm text-white/85 leading-snug">
                {expiringItems.length > 0
                  ? `Aprovecha ${expiringItems.length} por vencer`
                  : 'Recetas con foto o tu nevera'}
              </p>
            </div>
          </TiltActionTile>

          {/* TILE 2: MI CASA Y NEVERA (Crisp White Card + Yuka Color Freshness Bar) */}
          <TiltActionTile
            delay={0.1}
            ariaLabel="Mi casa y nevera. Ver todos tus alimentos"
            onClick={() => onNavigate('casa')}
            className="group relative overflow-hidden rounded-3xl bg-surface text-ink p-4 sm:p-5 min-h-[178px] sm:min-h-[205px] flex flex-col justify-between border border-line shadow-[0_4px_16px_rgba(11,47,80,0.05)] hover:border-brand-line"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <Refrigerator className="h-6 w-6" />
              </div>
              <div className="text-right">
                <AnimatedCounter
                  value={availableItems.length}
                  className="font-display text-2xl sm:text-3xl font-extrabold text-navy leading-none block"
                />
                <span className="text-[11px] font-semibold text-ink-muted">en casa</span>
              </div>
            </div>

            <div className="space-y-2.5 pt-3">
              <div>
                <p className="font-display text-lg sm:text-xl font-extrabold text-navy leading-tight">
                  Mi despensa
                </p>
                <p className="text-xs sm:text-sm text-ink-secondary leading-snug mt-0.5">
                  Nevera, despensa y caducidades
                </p>
              </div>

              {/* Yuka-style instant color freshness bar */}
              <div
                aria-hidden="true"
                className="flex h-2 w-full overflow-hidden rounded-full bg-surface-muted gap-0.5"
              >
                {inventory.length === 0 ? (
                  <div className="h-full w-full bg-brand-line/60" />
                ) : (
                  <>
                    {freshPct > 0 && (
                      <div
                        className="h-full bg-brand rounded-full"
                        style={{ width: `${Math.max(12, freshPct)}%` }}
                      />
                    )}
                    {warnPct > 0 && (
                      <div
                        className="h-full bg-warning rounded-full"
                        style={{ width: `${Math.max(12, warnPct)}%` }}
                      />
                    )}
                    {urgentPct > 0 && (
                      <div
                        className="h-full bg-danger rounded-full"
                        style={{ width: `${Math.max(12, urgentPct)}%` }}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          </TiltActionTile>

          {/* TILE 3: MI COMPRA (Soft Mint Surface + Live Animated Counter) */}
          <TiltActionTile
            delay={0.15}
            ariaLabel="Mi compra. Abrir lista de la compra"
            onClick={() => onNavigate('compra')}
            className="group relative overflow-hidden rounded-3xl bg-brand-soft text-navy p-4 sm:p-5 min-h-[178px] sm:min-h-[205px] flex flex-col justify-between border border-brand-line shadow-[0_4px_16px_rgba(15,107,74,0.07)] hover:border-brand"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-surface text-brand shadow-xs">
                <ShoppingCart className="h-6 w-6" />
              </div>
              <div className="text-right">
                <AnimatedCounter
                  value={pendingShoppingCount}
                  className="font-display text-2xl sm:text-3xl font-extrabold text-brand-ink leading-none block"
                />
                <span className="text-[11px] font-semibold text-brand-ink/75">
                  {pendingShoppingCount === 1 ? 'pendiente' : 'pendientes'}
                </span>
              </div>
            </div>

            <div className="space-y-1 pt-3">
              <p className="font-display text-lg sm:text-xl font-extrabold text-navy leading-tight">
                Mi compra
              </p>
              <p className="text-xs sm:text-sm text-brand-ink/85 leading-snug line-clamp-2">
                {pendingShoppingItems.length > 0
                  ? pendingShoppingItems
                      .slice(0, 2)
                      .map((i) => i.name)
                      .join(', ')
                  : 'Lista al día · Modo súper'}
              </p>
            </div>
          </TiltActionTile>

          {/* TILE 4: MENÚ SEMANAL (Deep Navy Authority Card + Dish Preview) */}
          <TiltActionTile
            delay={0.2}
            ariaLabel="Menú semanal. Ver o confeccionar comidas de la semana"
            onClick={() => onNavigate('comidas', 'week')}
            className="group relative overflow-hidden rounded-3xl bg-navy text-white p-4 sm:p-5 min-h-[178px] sm:min-h-[205px] flex flex-col justify-between shadow-[0_8px_24px_rgba(11,47,80,0.22)] border border-navy-hover"
          >
            {nextMeal && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-4 -bottom-4 h-28 w-28 sm:h-36 sm:w-36 rounded-full overflow-hidden opacity-30 ring-4 ring-white/15 transition-transform duration-300 group-hover:scale-105"
              >
                <Image
                  src={getRecipeImagePath(
                    nextMeal.imageCategory,
                    nextMeal.dishName,
                    nextMeal.slot
                  )}
                  alt=""
                  fill
                  sizes="144px"
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              </div>
            )}

            <div className="relative flex items-start justify-between gap-2">
              <div className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-white/14 text-brand-soft">
                <CalendarDays className="h-6 w-6" />
              </div>
              <div className="text-right">
                <AnimatedCounter
                  value={upcomingMeals.length}
                  className="font-display text-2xl sm:text-3xl font-extrabold text-white leading-none block"
                />
                <span className="text-[11px] font-semibold text-white/75">
                  {upcomingMeals.length === 1 ? 'plato' : 'platos'}
                </span>
              </div>
            </div>

            <div className="relative space-y-1 pt-3">
              <p className="font-display text-lg sm:text-xl font-extrabold leading-tight">
                Menú semanal
              </p>
              <p className="text-xs sm:text-sm text-white/80 leading-snug line-clamp-2">
                {nextMeal
                  ? `Próximo: ${nextMeal.dishName}`
                  : 'Planifica tus comidas en 1 toque'}
              </p>
            </div>
          </TiltActionTile>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 4. FIGMA-INSPIRED "¿QUÉ PUEDO COCINAR?" PANTRY-MATCHED RECIPE FEED    */}
      {/* ===================================================================== */}
      <section aria-label="¿Qué puedo cocinar?" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy">
              ¿Qué puedo cocinar?
            </h2>
            <p className="text-xs sm:text-sm text-ink-secondary">
              Ideas adaptadas a lo que ya tienes en casa
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('comidas', 'today')}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2.5 text-sm font-semibold text-brand hover:bg-brand-soft transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Ver recetas</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Horizontal Interactive Filter Strip (Figma Screen 1) */}
        <div
          role="tablist"
          aria-label="Filtrar ideas de cocina"
          className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
        >
          {(
            [
              { id: 'todo', label: 'Todas' },
              {
                id: 'caduca',
                label:
                  expiringItems.length > 0
                    ? `Por vencer (${expiringItems.length})`
                    : 'Por vencer',
              },
              { id: 'comida', label: 'Comida' },
              { id: 'cena', label: 'Cena' },
              { id: 'rapido', label: 'Rápidas' },
            ] as const
          ).map((f) => {
            const active = cookFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCookFilter(f.id)}
                className={`min-h-[40px] shrink-0 rounded-full px-4 text-sm font-semibold transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                  active
                    ? 'bg-brand text-white shadow-[0_3px_10px_rgba(15,107,74,0.24)]'
                    : 'bg-surface border border-line text-ink-secondary hover:border-brand-line hover:text-navy'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Clean White Horizontal Recipe Cards with Floating Match % Badge */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredCookFeed.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={card.onOpen}
              className="group flex items-center gap-3.5 sm:gap-4 rounded-[22px] bg-surface border border-line p-3 sm:p-3.5 text-left shadow-[0_2px_10px_rgba(11,47,80,0.035)] hover:border-brand-line hover:shadow-[0_8px_22px_rgba(11,47,80,0.08)] active:scale-[0.99] transition-[border-color,box-shadow,transform] duration-150 cursor-pointer"
            >
              <div className="relative h-[88px] w-[88px] sm:h-[96px] sm:w-[96px] shrink-0 overflow-hidden rounded-2xl bg-cream">
                <Image
                  src={card.imageSrc}
                  alt={card.title}
                  fill
                  sizes="96px"
                  referrerPolicy="no-referrer"
                  className="object-cover transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-105"
                />
                <span className="absolute top-1.5 left-1.5 rounded-full bg-brand px-2 py-0.5 text-[11px] font-extrabold text-white shadow-sm tabular-nums">
                  {card.matchPct}% casa
                </span>
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <h3 className="font-display text-[15px] sm:text-base font-extrabold text-navy leading-snug line-clamp-2">
                  {card.title}
                </h3>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
                    {card.tagPrimary}
                  </span>
                  <span className="rounded-md bg-brand-soft/65 px-2 py-0.5 text-[11px] font-semibold text-brand-ink">
                    {card.tagSecondary}
                  </span>
                </div>

                <div className="flex items-center gap-3 pt-0.5 text-xs font-medium text-ink-muted tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-brand" />
                    {card.prepTime}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Flame className="h-3.5 w-3.5 text-warning" />
                    {card.metaRight}
                  </span>
                </div>
              </div>

              <ChevronRight className="h-5 w-5 shrink-0 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-brand" />
            </button>
          ))}
        </div>

        {/* Compact Secondary Utility Strip: Tomatito Chat + Supermercados cercanos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={() => onOpenAssistant()}
            className="group flex min-h-[60px] items-center justify-between gap-3 rounded-2xl bg-surface border border-line px-4 py-3 text-left hover:border-brand-line hover:bg-brand-soft/30 active:scale-[0.985] transition-[background-color,border-color,transform] duration-150 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <TomatitoAvatar size={40} className="shrink-0" />
              <div className="min-w-0">
                <p className="font-display text-sm sm:text-base font-extrabold text-navy truncate">
                  Preguntar a Tomatito
                </p>
                <p className="text-xs text-ink-secondary truncate">
                  Ideas, sustituciones o dudas por voz
                </p>
              </div>
            </div>
            <Sparkles className="h-4 w-4 text-brand shrink-0 transition-transform duration-150 group-hover:scale-110" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('cerca')}
            className="group flex min-h-[60px] items-center justify-between gap-3 rounded-2xl bg-surface border border-line px-4 py-3 text-left hover:border-navy-line hover:bg-navy-soft/40 active:scale-[0.985] transition-[background-color,border-color,transform] duration-150 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-soft text-navy">
                <MapPin className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="font-display text-sm sm:text-base font-extrabold text-navy truncate">
                  Supermercados cercanos
                </p>
                <p className="text-xs text-ink-secondary truncate">
                  {household.defaultLocation || 'Horarios y cómo llegar en tu zona'}
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-ink-secondary shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-navy" />
          </button>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 5. FRESHNESS ALERTS (Products to Rescue First)                        */}
      {/* ===================================================================== */}
      {expiringItems.length > 0 && (
        <SurfaceCard padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line-subtle">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cream border border-cream-line text-warning">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-extrabold text-navy">
                  Aprovechar primero
                </h2>
                <p className="text-xs sm:text-sm text-ink-secondary">
                  Alimentos que vencen antes en tu nevera
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="tonal"
                size="sm"
                onClick={() =>
                  onOpenAssistant(
                    `¿Qué puedo cocinar aprovechando estos alimentos próximos a caducar: ${expiringItems
                      .slice(0, 4)
                      .map((e) => e.item.name)
                      .join(', ')}?`
                  )
                }
              >
                <ChefHat className="h-4 w-4 shrink-0" />
                <span>Cocinar con estos</span>
              </Button>
              <button
                type="button"
                onClick={() => onNavigate('casa', 'filter:caducidad')}
                className="inline-flex min-h-[40px] items-center gap-0.5 rounded-xl px-2 text-sm font-semibold text-navy hover:bg-surface-muted transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Ver todos</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {expiringItems.slice(0, 4).map(({ item, expiry }) => {
              const icon = getFoodIconImage(item.name, item.category);
              const urgent = expiry.status === 'caducado' || (expiry.daysLeft ?? 99) <= 1;
              return (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-surface-subtle border border-line-subtle p-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-line bg-surface">
                      <Image
                        src={icon.src}
                        alt={icon.label}
                        width={48}
                        height={48}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[15px] font-bold text-navy truncate">{item.name}</p>
                      <p className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold mt-0.5">
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            urgent ? 'bg-danger' : 'bg-warning'
                          }`}
                        />
                        <span className={urgent ? 'text-danger' : 'text-warning-ink'}>
                          {expiry.label}
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-semibold tabular-nums text-ink-secondary whitespace-nowrap shrink-0">
                    {item.quantity} {item.unit}
                  </span>
                </li>
              );
            })}
          </ul>
        </SurfaceCard>
      )}

      {/* ===================================================================== */}
      {/* 6. TOMATITO PROACTIVE SUGGESTIONS                                     */}
      {/* ===================================================================== */}
      <TomatitoRecommendations
        household={household}
        uid={uid}
        memory={memory}
        inventory={inventory}
        shoppingList={shoppingList}
        meals={meals}
        weeklyPlan={weeklyPlan}
        purchaseHistory={purchaseHistory}
        onAskTomatito={(prompt) => onOpenAssistant(prompt)}
        onNavigate={onNavigate}
        onNotify={onNotify}
      />
    </div>
  );
}
