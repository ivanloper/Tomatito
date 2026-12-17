'use client';

import React, { useMemo, useState } from 'react';
import { ArrowRight, BellOff, ChevronDown, Loader2 } from 'lucide-react';
import {
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  ProactiveFrequency,
  PurchaseHistory,
  ShoppingItem,
  WeeklyMealPlan,
} from '@/lib/types';
import {
  TomatitoRecommendation,
  computeTomatitoRecommendations,
} from '@/lib/recommendations-engine';
import {
  saveHouseholdMemory,
  syncLowStockToShoppingList,
  upsertShoppingItems,
} from '@/lib/household-service';
import { TomatitoAvatar } from './TomatitoAvatar';
import { SurfaceCard } from './ui/primitives';

interface TomatitoRecommendationsProps {
  household: Household;
  uid: string;
  memory: HouseholdMemory | null;
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
  onAskTomatito: (prompt: string) => void;
  onNavigate: (section: 'inicio' | 'casa' | 'comidas' | 'compra' | 'cerca' | 'ajustes') => void;
  onNotify: (msg: string) => void;
}

const FREQUENCY_OPTIONS: Array<{ value: ProactiveFrequency; label: string }> = [
  { value: 'diaria', label: 'Sugerencias diarias' },
  { value: 'semanal', label: 'Resumen semanal' },
  { value: 'solo_urgente', label: 'Solo avisos urgentes' },
  { value: 'desactivada', label: 'Desactivadas' },
];

export function TomatitoRecommendations({
  household,
  uid,
  memory,
  inventory,
  shoppingList,
  meals,
  weeklyPlan,
  purchaseHistory,
  onAskTomatito,
  onNavigate,
  onNotify,
}: TomatitoRecommendationsProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingFreq, setSavingFreq] = useState(false);

  const currentFreq: ProactiveFrequency = memory?.proactiveFrequency || 'diaria';

  const recommendations = useMemo(
    () =>
      computeTomatitoRecommendations({
        inventory,
        shoppingList,
        meals,
        weeklyPlan,
        purchaseHistory,
        memory,
      }),
    [inventory, shoppingList, meals, weeklyPlan, purchaseHistory, memory]
  );

  const handleFrequencyChange = async (nextFreq: ProactiveFrequency) => {
    setSavingFreq(true);
    try {
      await saveHouseholdMemory(household, uid, memory, {
        proactiveFrequency: nextFreq,
      });
      onNotify('Preferencia de recomendaciones de Tomatito guardada.');
    } catch {
      onNotify('No se pudo actualizar la frecuencia ahora mismo.');
    } finally {
      setSavingFreq(false);
    }
  };

  const handleAction = async (rec: TomatitoRecommendation) => {
    if (rec.actionType === 'ask_tomatito' && rec.actionPrompt) {
      onAskTomatito(rec.actionPrompt);
      return;
    }
    if (rec.actionType === 'open_meals') {
      onNavigate('comidas');
      return;
    }
    if (rec.actionType === 'open_shopping') {
      onNavigate('compra');
      return;
    }
    if (rec.actionType === 'open_inventory_expiry') {
      onNavigate('casa');
      return;
    }
    if (rec.actionType === 'sync_low_stock') {
      setBusyId(rec.id);
      try {
        const result = await syncLowStockToShoppingList(household, uid, inventory, shoppingList);
        onNotify(
          result.added > 0
            ? `${result.added} ${result.added === 1 ? 'producto añadido' : 'productos añadidos'} a tu lista de la compra.`
            : 'Tu lista de la compra ya está al día.'
        );
      } catch {
        onNotify('No se pudo actualizar la lista de la compra.');
      } finally {
        setBusyId(null);
      }
      return;
    }
    if (rec.actionType === 'add_shopping_items' && rec.itemsToAdd?.length) {
      setBusyId(rec.id);
      try {
        const result = await upsertShoppingItems(
          household,
          uid,
          shoppingList,
          rec.itemsToAdd.map((name) => ({
            name,
            category: 'Despensa',
            quantity: 1,
            unit: 'unidades',
            source: 'receta',
            notes: 'Sugerido por Tomatito',
          }))
        );
        onNotify(
          `Añadidos ${result.added + result.updated} productos a tu lista de la compra.`
        );
      } catch {
        onNotify('No se pudieron añadir los productos.');
      } finally {
        setBusyId(null);
      }
    }
  };

  return (
    <SurfaceCard padding="md" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <TomatitoAvatar size={40} />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-extrabold text-navy truncate">
              Tomatito te recomienda
            </h2>
          </div>
        </div>

        <div className="relative shrink-0 self-start sm:self-auto">
          <select
            aria-label="Frecuencia de recomendaciones de Tomatito"
            value={currentFreq}
            disabled={savingFreq}
            onChange={(e) => handleFrequencyChange(e.target.value as ProactiveFrequency)}
            className="min-h-[42px] appearance-none rounded-xl border border-line-strong bg-surface-subtle pl-3.5 pr-9 text-sm font-semibold text-navy hover:border-ink-muted/60 focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none cursor-pointer transition-[border-color,background-color] duration-150"
          >
            {FREQUENCY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-secondary" />
        </div>
      </div>

      {currentFreq === 'desactivada' ? (
        <div className="flex items-center gap-3 rounded-xl bg-surface-subtle px-4 py-3 text-sm text-ink-secondary">
          <BellOff className="h-5 w-5 shrink-0 text-ink-muted" />
          <span>Sugerencias desactivadas.</span>
        </div>
      ) : recommendations.length === 0 ? (
        <div className="rounded-xl bg-brand-soft/75 border border-brand-line/60 px-4 py-3 text-sm font-medium text-brand-ink">
          Todo al día en tu despensa y menú.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {recommendations.map((rec) => {
            const isBusy = busyId === rec.id;
            const toneClass =
              rec.urgency === 'alta'
                ? 'bg-cream border border-cream-line'
                : rec.urgency === 'media'
                  ? 'bg-brand-soft/65 border border-brand-line/70'
                  : 'bg-surface-subtle border border-line-subtle';

            return (
              <div
                key={rec.id}
                className={`flex flex-col justify-between gap-3 rounded-xl p-4 ${toneClass}`}
              >
                <div className="space-y-1">
                  <p className="font-display text-[15px] font-extrabold text-navy leading-snug">
                    {rec.title}
                  </p>
                  <p className="text-sm text-ink-secondary leading-relaxed">
                    {rec.description}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleAction(rec)}
                  className="inline-flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl bg-surface border border-line px-3.5 py-2 text-sm font-semibold text-brand hover:bg-brand-soft hover:border-brand-line active:scale-[0.98] disabled:opacity-55 transition-[background-color,border-color,transform] duration-150 cursor-pointer"
                >
                  <span>{isBusy ? 'Guardando...' : rec.actionLabel}</span>
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </SurfaceCard>
  );
}
