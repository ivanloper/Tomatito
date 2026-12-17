'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  Pencil,
  ShieldCheck,
} from 'lucide-react';
import {
  InventoryItem,
  formatSpanishDate,
  getDaysUntilExpiry,
  getLocationLabel,
} from '@/lib/types';
import { ShelfLifeEstimate, resolveItemExpiry } from '@/lib/shelf-life';
import { motion } from 'motion/react';
import { getFoodIconImage } from '@/lib/food-icon';
import { Button, SurfaceCard } from './ui/primitives';
import { AnimatedCounter } from './MotionPrimitives';

type PanelBucket = 'urgente' | 'semana' | 'mes' | 'todos';

interface EvaluatedExpiryItem {
  item: InventoryItem;
  estimate: ShelfLifeEstimate;
  effectivePurchaseDate: string;
  effectiveExpiryDate: string;
  daysLeft: number | null;
  totalShelfDays: number | null;
  remainingPercent: number;
  urgency: 'expired' | 'urgent' | 'soon' | 'ok' | 'none';
  statusText: string;
  isEstimated: boolean;
  isLegacyFallback: boolean;
}

interface ExpiryControlPanelProps {
  inventory: InventoryItem[];
  onEditItem: (item: InventoryItem) => void;
  onMarkConsumed: (item: InventoryItem) => Promise<void> | void;
  onFilterExpiringInList: () => void;
  onCookWithExpiring?: (itemNames: string[]) => void;
  onBackfillLegacyExpiries?: () => Promise<void>;
}

function daysBetweenISO(startIso: string, endIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return null;
  }
  const [y1, m1, d1] = startIso.split('-').map(Number);
  const [y2, m2, d2] = endIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

function formatRemainingText(daysLeft: number, expiryType: InventoryItem['expiryType']): string {
  const isBestBefore = expiryType === 'consumo_preferente';
  if (daysLeft < 0) {
    const abs = Math.abs(daysLeft);
    return isBestBefore
      ? `Consumo pref. superado hace ${abs} ${abs === 1 ? 'día' : 'días'}`
      : `Caducado hace ${abs} ${abs === 1 ? 'día' : 'días'}`;
  }
  if (daysLeft === 0) {
    return isBestBefore ? 'Consumo pref. hoy' : 'Caduca hoy';
  }
  if (daysLeft === 1) {
    return isBestBefore ? 'Consumo pref. mañana' : 'Caduca mañana';
  }
  if (daysLeft <= 30) {
    return `Quedan ${daysLeft} días`;
  }
  const months = Math.round(daysLeft / 30);
  if (months < 12) {
    return `Quedan ~${months} ${months === 1 ? 'mes' : 'meses'}`;
  }
  const years = Math.round((daysLeft / 365) * 10) / 10;
  return `Quedan ~${String(years).replace('.', ',')} años`;
}

export function ExpiryControlPanel({
  inventory,
  onEditItem,
  onMarkConsumed,
  onFilterExpiringInList,
  onCookWithExpiring,
  onBackfillLegacyExpiries,
}: ExpiryControlPanelProps) {
  const [activeBucket, setActiveBucket] = useState<PanelBucket>('urgente');
  const [userSelectedBucket, setUserSelectedBucket] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [backfilling, setBackfilling] = useState(false);

  const evaluated = useMemo<EvaluatedExpiryItem[]>(() => {
    const activeItems = inventory.filter((item) => item.quantity > 0);
    const results: EvaluatedExpiryItem[] = [];

    for (const item of activeItems) {
      const resolved = resolveItemExpiry(item);
      const { estimate, purchaseDate, expiryDate, expiryType, expiryEstimated, isLegacyFallback } =
        resolved;
      const daysLeft = expiryDate ? getDaysUntilExpiry(expiryDate) : null;

      let totalShelfDays: number | null = estimate.days;
      if (purchaseDate && expiryDate) {
        const span = daysBetweenISO(purchaseDate, expiryDate);
        if (span !== null && span > 0) {
          totalShelfDays = span;
        }
      }

      let remainingPercent = 100;
      if (daysLeft === null) {
        remainingPercent = 100;
      } else if (daysLeft <= 0) {
        remainingPercent = 0;
      } else if (totalShelfDays && totalShelfDays > 0) {
        remainingPercent = Math.max(4, Math.min(100, Math.round((daysLeft / totalShelfDays) * 100)));
      } else {
        remainingPercent = daysLeft <= 3 ? 15 : daysLeft <= 7 ? 35 : 75;
      }

      let urgency: EvaluatedExpiryItem['urgency'] = 'none';
      if (daysLeft !== null) {
        if (daysLeft < 0) urgency = 'expired';
        else if (daysLeft <= 3) urgency = 'urgent';
        else if (daysLeft <= 7) urgency = 'soon';
        else urgency = 'ok';
      }

      const statusText =
        daysLeft !== null
          ? formatRemainingText(daysLeft, expiryType)
          : estimate.days === null
            ? 'Sin caducidad'
            : `Vida útil media: ${estimate.rangeLabel}`;

      results.push({
        item,
        estimate,
        effectivePurchaseDate: purchaseDate,
        effectiveExpiryDate: expiryDate,
        daysLeft,
        totalShelfDays,
        remainingPercent,
        urgency,
        statusText,
        isEstimated: expiryEstimated,
        isLegacyFallback,
      });
    }

    return results.sort((a, b) => {
      const aDays = a.daysLeft ?? 999999;
      const bDays = b.daysLeft ?? 999999;
      if (aDays !== bDays) return aDays - bDays;
      return a.item.name.localeCompare(b.item.name, 'es');
    });
  }, [inventory]);

  const buckets = useMemo(() => {
    const urgente = evaluated.filter((e) => e.daysLeft !== null && e.daysLeft <= 3);
    const semana = evaluated.filter((e) => e.daysLeft !== null && e.daysLeft > 3 && e.daysLeft <= 7);
    const mes = evaluated.filter((e) => e.daysLeft !== null && e.daysLeft > 7 && e.daysLeft <= 30);
    const tracked = evaluated.filter((e) => e.daysLeft !== null);
    const legacyCount = evaluated.filter((e) => e.isLegacyFallback).length;
    return { urgente, semana, mes, tracked, legacyCount };
  }, [evaluated]);

  const effectiveBucket: PanelBucket = useMemo(() => {
    if (userSelectedBucket) return activeBucket;
    if (buckets.urgente.length > 0) return 'urgente';
    if (buckets.semana.length > 0) return 'semana';
    if (buckets.mes.length > 0) return 'mes';
    return 'todos';
  }, [activeBucket, userSelectedBucket, buckets]);

  const visiblePool = useMemo(() => {
    switch (effectiveBucket) {
      case 'urgente':
        return buckets.urgente;
      case 'semana':
        return buckets.semana;
      case 'mes':
        return buckets.mes;
      case 'todos':
      default:
        return buckets.tracked;
    }
  }, [effectiveBucket, buckets]);

  const displayedItems = expanded ? visiblePool : visiblePool.slice(0, 5);
  const attentionItems = useMemo(
    () => evaluated.filter((e) => e.daysLeft !== null && e.daysLeft <= 7),
    [evaluated]
  );

  if (evaluated.length === 0) return null;

  const handleConsume = async (item: InventoryItem) => {
    setBusyItemId(item.id);
    try {
      await onMarkConsumed(item);
    } finally {
      setBusyItemId(null);
    }
  };

  const handleBackfill = async () => {
    if (!onBackfillLegacyExpiries) return;
    setBackfilling(true);
    try {
      await onBackfillLegacyExpiries();
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <SurfaceCard
      padding="none"
      aria-label="Control de caducidad de tu despensa"
      className="overflow-hidden"
    >
      {/* Header */}
      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line-subtle">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy">
            Control de caducidad y vida útil
          </h2>
          <p className="text-sm text-ink-secondary mt-0.5">
            {attentionItems.length > 0
              ? `${attentionItems.length} ${
                  attentionItems.length === 1
                    ? 'producto conviene consumirlo esta semana'
                    : 'productos conviene consumirlos esta semana'
                } según su fecha de compra y vida útil.`
              : `Seguimiento activo sobre ${buckets.tracked.length} productos con fecha estimada o exacta.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {buckets.legacyCount > 0 && onBackfillLegacyExpiries && (
            <Button
              variant="tonal"
              size="sm"
              disabled={backfilling}
              onClick={handleBackfill}
            >
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span>
                {backfilling
                  ? 'Guardando fechas...'
                  : `Guardar fechas (${buckets.legacyCount})`}
              </span>
            </Button>
          )}
          {attentionItems.length > 0 && onCookWithExpiring && (
            <Button
              variant="primary"
              size="sm"
              onClick={() =>
                onCookWithExpiring(attentionItems.slice(0, 5).map((entry) => entry.item.name))
              }
            >
              <ChefHat className="h-4 w-4 shrink-0" />
              <span>Cocinar con lo próximo</span>
            </Button>
          )}
          {attentionItems.length > 0 && (
            <Button variant="secondary" size="sm" onClick={onFilterExpiringInList}>
              <span>Ver solo en la lista</span>
            </Button>
          )}
        </div>
      </div>

      {/* 4-column interactive KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-line-subtle border-b border-line-subtle bg-surface-subtle">
        {(
          [
            {
              id: 'urgente' as const,
              label: 'Urgente (≤ 3 días)',
              count: buckets.urgente.length,
              tone: buckets.urgente.length > 0 ? 'text-danger' : 'text-ink',
              sub: 'Caducados o hoy–3 d',
            },
            {
              id: 'semana' as const,
              label: 'Esta semana (4–7 d)',
              count: buckets.semana.length,
              tone: buckets.semana.length > 0 ? 'text-warning' : 'text-ink',
              sub: 'Planificar en menú',
            },
            {
              id: 'mes' as const,
              label: 'Próximo mes (8–30 d)',
              count: buckets.mes.length,
              tone: 'text-brand',
              sub: 'Seguimiento medio',
            },
            {
              id: 'todos' as const,
              label: 'Con seguimiento',
              count: buckets.tracked.length,
              tone: 'text-ink',
              sub: `De ${evaluated.length} en casa`,
            },
          ] as const
        ).map((kpi) => {
          const isSelected = effectiveBucket === kpi.id;
          return (
            <button
              key={kpi.id}
              type="button"
              onClick={() => {
                setUserSelectedBucket(true);
                setActiveBucket(kpi.id);
                setExpanded(false);
              }}
              className={`relative p-3.5 sm:p-4 text-left transition-colors cursor-pointer ${
                isSelected ? 'bg-surface' : 'hover:bg-surface-muted/60'
              }`}
            >
              {isSelected && (
                <motion.span
                  layoutId="expiry-kpi-indicator"
                  transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2.5px] bg-brand"
                />
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary truncate">{kpi.label}</span>
                {isSelected && (
                  <span className="text-[11px] font-semibold text-brand whitespace-nowrap">
                    Activo
                  </span>
                )}
              </div>
              <p className={`mt-1.5 text-2xl sm:text-3xl font-bold tabular-nums leading-none ${kpi.tone}`}>
                <AnimatedCounter value={kpi.count} />
              </p>
              <p className="mt-1 text-xs text-ink-muted truncate">{kpi.sub}</p>
            </button>
          );
        })}
      </div>

      {/* Expiring items rows */}
      {visiblePool.length === 0 ? (
        <div className="p-6 flex items-center gap-3.5 text-ink">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm sm:text-[15px] font-semibold">
              No hay productos en este tramo de caducidad
            </p>
            <p className="text-xs sm:text-sm text-ink-muted">
              Pulsa en «Próximo mes» o «Con seguimiento» para ver el resto de fechas estimadas de tu despensa.
            </p>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-line-subtle">
          {displayedItems.map((entry) => {
            const {
              item,
              estimate,
              effectivePurchaseDate,
              effectiveExpiryDate,
              daysLeft,
              remainingPercent,
              urgency,
            } = entry;
            const foodIcon = getFoodIconImage(item.name, item.category);
            const isExpiredOrToday = urgency === 'expired' || (daysLeft !== null && daysLeft <= 1);
            const barColor =
              isExpiredOrToday
                ? 'bg-danger'
                : urgency === 'urgent' || urgency === 'soon'
                  ? 'bg-warning'
                  : 'bg-success';
            const statusColor = isExpiredOrToday
              ? 'text-danger'
              : urgency === 'urgent' || urgency === 'soon'
                ? 'text-warning'
                : 'text-success';

            return (
              <div
                key={item.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 hover:bg-surface-subtle transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
                    <Image
                      src={foodIcon.src}
                      alt={foodIcon.label}
                      width={48}
                      height={48}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <h3 className="text-[15px] sm:text-base font-bold text-navy break-words">
                        {item.name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs sm:text-sm font-semibold tabular-nums ${statusColor}`}
                      >
                        {isExpiredOrToday ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : urgency === 'urgent' || urgency === 'soon' ? (
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        {entry.statusText}
                      </span>
                    </div>

                    {/* Freshness shelf-life bar */}
                    <div className="flex items-center gap-3 max-w-md">
                      <div
                        className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted"
                        aria-hidden="true"
                      >
                        <div
                          className={`h-full rounded-full transition-[width] duration-200 ease-out ${barColor}`}
                          style={{ width: `${remainingPercent}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-medium text-ink-muted tabular-nums whitespace-nowrap">
                        Vida útil: {estimate.rangeLabel}
                      </span>
                    </div>

                    {/* Clean unboxed metadata */}
                    <p className="text-xs text-ink-muted">
                      {getLocationLabel(item.location)} ·{' '}
                      <span className="tabular-nums">
                        {item.quantity} {item.unit}
                      </span>
                      {effectivePurchaseDate && (
                        <> · Comprado: {formatSpanishDate(effectivePurchaseDate)}</>
                      )}
                      {effectiveExpiryDate && (
                        <>
                          {' '}
                          · {entry.isEstimated ? 'Est.' : 'Fecha'}:{' '}
                          {formatSpanishDate(effectiveExpiryDate)}
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 shrink-0 pl-14 sm:pl-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onEditItem(item)}
                    aria-label={`Editar fecha de ${item.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Ajustar</span>
                  </Button>
                  <Button
                    variant="tonal"
                    size="sm"
                    disabled={busyItemId === item.id}
                    onClick={() => handleConsume(item)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{busyItemId === item.id ? 'Guardando...' : 'Consumido'}</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {visiblePool.length > 5 && (
        <div className="border-t border-line-subtle px-4 py-2.5 bg-surface-subtle flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-brand hover:text-brand-hover"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-4 w-4" />
                <span>Mostrar menos</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-4 w-4" />
                <span>Mostrar {visiblePool.length - 5} productos más</span>
              </>
            )}
          </Button>
        </div>
      )}
    </SurfaceCard>
  );
}
