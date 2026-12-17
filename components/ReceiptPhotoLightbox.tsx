'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { formatSpanishDate } from '@/lib/types';

interface ReceiptPhotoLightboxProps {
  open: boolean;
  imageUrl: string;
  storeName?: string;
  purchaseDate: string;
  purchaseTime?: string;
  onClose: () => void;
}

const ZOOM_STEPS = [1, 1.5, 2.25, 3];

export function ReceiptPhotoLightbox({
  open,
  imageUrl,
  storeName,
  purchaseDate,
  purchaseTime,
  onClose,
}: ReceiptPhotoLightboxProps) {
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !imageUrl) return null;

  const handleZoomIn = () => {
    setZoom((prev) => {
      const next = ZOOM_STEPS.find((z) => z > prev + 0.05);
      return next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
    });
  };

  const handleZoomOut = () => {
    setZoom((prev) => {
      const reversed = [...ZOOM_STEPS].reverse();
      const next = reversed.find((z) => z < prev - 0.05);
      return next ?? ZOOM_STEPS[0];
    });
  };

  const handleToggleQuickZoom = () => {
    setZoom((prev) => (prev > 1.05 ? 1 : 2.25));
  };

  const dateLabel = purchaseDate ? formatSpanishDate(purchaseDate) : '';
  const heading = storeName?.trim() || 'Ticket de compra';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Foto del ticket de ${heading}`}
      className="fixed inset-0 z-[70] flex flex-col bg-ink/95 backdrop-blur-xs"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6 text-white">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold truncate">{heading}</h2>
          {(dateLabel || purchaseTime) && (
            <p className="mt-0.5 flex items-center gap-1.5 text-xs sm:text-sm text-white/75 tabular-nums">
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              <span>
                {dateLabel}
                {purchaseTime ? ` · ${purchaseTime}` : ''}
              </span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= 1}
            aria-label="Alejar"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 transition-colors"
          >
            <ZoomOut className="h-5 w-5" />
          </button>
          <span className="min-w-[52px] text-center text-xs sm:text-sm font-semibold tabular-nums text-white/90">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            aria-label="Ampliar"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 transition-colors"
          >
            <ZoomIn className="h-5 w-5" />
          </button>
          {zoom > 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Restablecer zoom"
              className="hidden sm:flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              onClose();
            }}
            aria-label="Cerrar foto del ticket"
            className="ml-1 flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Scrollable Zoom Viewport */}
      <div
        className="flex-1 overflow-auto p-4 sm:p-6"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setZoom(1);
            onClose();
          }
        }}
      >
        <div
          className={`mx-auto flex min-h-full items-center justify-center ${
            zoom > 1 ? 'items-start' : ''
          }`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={`Ticket de ${heading} del ${dateLabel}`}
            onClick={handleToggleQuickZoom}
            style={{
              width: zoom === 1 ? 'auto' : `${Math.round(zoom * 100)}%`,
              maxWidth: zoom === 1 ? 'min(92vw, 760px)' : 'none',
              maxHeight: zoom === 1 ? '80vh' : 'none',
            }}
            className={`rounded-xl bg-white shadow-2xl select-none transition-[width,max-width] duration-150 ${
              zoom > 1 ? 'cursor-zoom-out' : 'cursor-zoom-in'
            }`}
          />
        </div>
      </div>
    </div>
  );
}
