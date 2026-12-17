'use client';

import React from 'react';
import {
  CheckCircle2,
  Home,
  MapPin,
  Users,
  ArrowRight,
  Settings,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { Household } from '@/lib/types';
import { Button, PageHeader, SurfaceCard } from './ui/primitives';
import type { AppSection } from './HomeView';

interface MyHomesViewProps {
  households: Household[];
  activeHousehold: Household;
  switchingHousehold: boolean;
  inventoryCount: number;
  pendingShoppingCount: number;
  plannedMealsCount: number;
  onSwitchHousehold: (targetId: string) => Promise<void>;
  onNavigate: (section: AppSection) => void;
}

export function MyHomesView({
  households,
  activeHousehold,
  switchingHousehold,
  inventoryCount,
  pendingShoppingCount,
  plannedMealsCount,
  onSwitchHousehold,
  onNavigate,
}: MyHomesViewProps) {
  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="¿En qué casa estás?"
        description="Cada casa tiene su propio inventario, lista de la compra, tickets, menú semanal, supermercados cercanos y memoria de Tomatito completamente independientes."
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {households.map((home) => {
          const isActive = home.id === activeHousehold.id;
          const locationLine =
            home.address ||
            home.defaultLocation ||
            [home.city, home.country].filter(Boolean).join(', ') ||
            'Sin ubicación configurada';
          const isSharedHome = home.id === 'casa_principal';

          return (
            <SurfaceCard
              key={home.id}
              padding="lg"
              className={`flex flex-col justify-between gap-5 transition-all ${
                isActive
                  ? 'border-2 border-brand bg-surface shadow-[0_10px_28px_rgba(15,107,74,0.1)]'
                  : 'border border-line bg-surface hover:border-brand-line'
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                        isActive
                          ? 'bg-brand text-white'
                          : 'bg-brand-soft text-brand'
                      }`}
                    >
                      <Home className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-extrabold text-navy truncate">
                        {home.name}
                      </h2>
                      <p className="text-xs font-semibold text-ink-muted">
                        {isSharedHome ? 'Hogar familiar compartido' : 'Hogar privado de Iván'}
                      </p>
                    </div>
                  </div>

                  {isActive && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand-ink shrink-0">
                      <CheckCircle2 className="h-3.5 w-3.5 text-brand" />
                      Activa
                    </span>
                  )}
                </div>

                <div className="space-y-2 text-sm text-ink-secondary">
                  <div className="flex items-start gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-brand mt-0.5" />
                    <span className="leading-snug">{locationLine}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 shrink-0 text-navy/60" />
                    <span>
                      {home.peopleCount || 1}{' '}
                      {(home.peopleCount || 1) === 1 ? 'persona' : 'personas'} en casa
                    </span>
                  </div>
                </div>

                {isActive && (
                  <div className="grid grid-cols-3 gap-2 rounded-2xl bg-canvas border border-line/80 p-3 text-center">
                    <div>
                      <p className="font-display text-lg font-extrabold text-navy tabular-nums">
                        {inventoryCount}
                      </p>
                      <p className="text-[11px] font-semibold text-ink-muted">En casa</p>
                    </div>
                    <div>
                      <p className="font-display text-lg font-extrabold text-navy tabular-nums">
                        {pendingShoppingCount}
                      </p>
                      <p className="text-[11px] font-semibold text-ink-muted">Compra</p>
                    </div>
                    <div>
                      <p className="font-display text-lg font-extrabold text-navy tabular-nums">
                        {plannedMealsCount}
                      </p>
                      <p className="text-[11px] font-semibold text-ink-muted">Menú</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {isActive ? (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => onNavigate('inicio')}
                      className="flex-1"
                    >
                      <span>Entrar en esta casa</span>
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => onNavigate('ajustes')}
                      aria-label={`Ajustes de ${home.name}`}
                    >
                      <Settings className="h-4 w-4" />
                      <span>Ajustes</span>
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="tonal"
                    disabled={switchingHousehold}
                    onClick={() => void onSwitchHousehold(home.id)}
                    fullWidth
                  >
                    {switchingHousehold ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Home className="h-4 w-4" />
                    )}
                    <span>Cambiar a {home.name}</span>
                  </Button>
                )}
              </div>
            </SurfaceCard>
          );
        })}
      </div>

      <SurfaceCard padding="md" className="bg-cream/65 border-cream-line">
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-brand shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm text-ink-secondary">
            <p className="font-bold text-navy">Separación total entre casas</p>
            <p className="leading-relaxed">
              Cambiar de casa actualiza al instante el inventario, la compra, los tickets, el planificador semanal, los supermercados cercanos y el historial de Tomatito. Ningún dato de Madrid se mezcla ni es visible desde la cuenta de Mutxamel.
            </p>
          </div>
        </div>
      </SurfaceCard>
    </div>
  );
}
