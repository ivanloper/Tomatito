'use client';

import React, { useState } from 'react';
import { Download, Share, CheckCircle2, Smartphone } from 'lucide-react';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { Button, ModalShell, SurfaceCard } from './ui/primitives';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export function PWAInstallButton({ variant = 'card' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'compact') return null;
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-brand-soft border border-brand-line p-4 text-brand-ink">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-brand" />
        <p className="text-sm font-semibold">
          Mi Casa ya está instalada como aplicación en este dispositivo.
        </p>
      </div>
    );
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'compact' ? (
        isInstallable || isIOS ? (
          <Button variant="tonal" size="sm" onClick={handleClick}>
            <Download className="h-4 w-4 shrink-0" />
            <span>Instalar</span>
          </Button>
        ) : null
      ) : (
        <SurfaceCard padding="md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  Instalar Mi Casa en tu móvil
                </h2>
                <p className="mt-0.5 text-sm text-ink-secondary">
                  Abre Mi Casa a pantalla completa con un toque y recibe avisos de caducidad igual que en una app nativa.
                </p>
              </div>
            </div>
            <Button
              variant="primary"
              onClick={handleClick}
              className="w-full sm:w-auto"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{isInstallable ? 'Instalar en este dispositivo' : 'Cómo instalar la app'}</span>
            </Button>
          </div>
        </SurfaceCard>
      )}

      <ModalShell
        open={showGuide}
        onClose={() => setShowGuide(false)}
        title="Añadir a la pantalla de inicio"
        maxWidth="max-w-md"
      >
        {isIOS ? (
          <ol className="space-y-3 text-[15px] text-ink-secondary list-decimal list-inside leading-relaxed">
            <li>
              Pulsa el botón <strong className="text-ink">Compartir</strong>{' '}
              <Share className="inline h-4 w-4 text-brand" /> en la barra inferior de Safari.
            </li>
            <li>
              Baja un poco y pulsa <strong className="text-ink">Añadir a pantalla de inicio</strong>.
            </li>
            <li>
              Pulsa <strong className="text-ink">Añadir</strong> arriba a la derecha.
            </li>
          </ol>
        ) : (
          <ol className="space-y-3 text-[15px] text-ink-secondary list-decimal list-inside leading-relaxed">
            <li>
              Pulsa el menú de los <strong className="text-ink">tres puntos (⋮)</strong> en la esquina superior derecha de Chrome.
            </li>
            <li>
              Toca <strong className="text-ink">Instalar aplicación</strong> o <strong className="text-ink">Añadir a pantalla de inicio</strong>.
            </li>
            <li>
              Confirma pulsando <strong className="text-ink">Instalar</strong>.
            </li>
          </ol>
        )}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={() => setShowGuide(false)}
          className="mt-6"
        >
          Entendido
        </Button>
      </ModalShell>
    </>
  );
}
