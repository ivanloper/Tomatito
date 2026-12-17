'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Loader2,
  ReceiptText,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  HOME_CATEGORIES,
  Household,
  InventoryItem,
  LOCATIONS,
  ProductCategory,
  StorageLocation,
  UNITS,
  UnitType,
  VisionDetectedProduct,
  VisionTicketItem,
  VisionTicketResult,
} from '@/lib/types';
import { authorizedFetch } from '@/lib/authorized-fetch';
import {
  compressImageFileForVision,
  compressImageForReceiptArchive,
} from '@/lib/image-compress';
import {
  addMultipleInventoryItems,
  saveTicketProductsAndHistory,
} from '@/lib/household-service';
import { TomatitoAvatar } from './TomatitoAvatar';
import { ReceiptPhotoLightbox } from './ReceiptPhotoLightbox';
import { Button, FieldInput, FieldLabel, SegmentedControl, StatusBanner } from './ui/primitives';

export type VisionModalMode = 'photo' | 'ticket';

const COMPACT_FIELD_CLASS =
  'w-full min-h-[40px] rounded-xl border border-line-strong bg-surface-subtle px-3 text-sm text-ink placeholder:text-ink-muted transition-[background-color,border-color,box-shadow] duration-150 hover:border-ink-muted/60 focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none';

const COMPACT_SELECT_CLASS =
  'w-full min-h-[40px] rounded-xl border border-line-strong bg-surface-subtle px-2.5 text-sm text-ink cursor-pointer transition-[background-color,border-color,box-shadow] duration-150 hover:border-ink-muted/60 focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none';

interface VisionCaptureModalProps {
  open: boolean;
  mode: VisionModalMode;
  household: Household;
  uid: string;
  inventory: InventoryItem[];
  onClose: () => void;
  onModeChange: (mode: VisionModalMode) => void;
  onSaved: (message: string) => void;
}

const HOME_CAT_SET = new Set<string>(HOME_CATEGORIES);

function countExtraTicketFields(ticket: VisionTicketResult | null): number {
  if (!ticket) return 0;
  let count = 0;
  if (ticket.storeAddress) count++;
  if (ticket.purchaseTime) count++;
  if (ticket.registerNumber) count++;
  if (ticket.cashierName) count++;
  if (ticket.terminalId) count++;
  if (ticket.website) count++;
  if (ticket.qrCodeText) count++;
  if (ticket.invoiceNumber) count++;
  if (ticket.paymentMethod) count++;
  if (ticket.taxBreakdown.length > 0) count++;
  return count;
}

export function VisionCaptureModal({
  open,
  mode,
  household,
  uid,
  inventory,
  onClose,
  onModeChange,
  onSaved,
}: VisionCaptureModalProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState('');
  const [archivePhotoDataUrl, setArchivePhotoDataUrl] = useState('');
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [contextHint, setContextHint] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Photo products state
  const [sceneSummary, setSceneSummary] = useState('');
  const [detectedProducts, setDetectedProducts] = useState<VisionDetectedProduct[]>([]);

  // Ticket state
  const [ticketResult, setTicketResult] = useState<VisionTicketResult | null>(null);
  const [saveTicketHistory, setSaveTicketHistory] = useState(true);
  const [showMoreTicketData, setShowMoreTicketData] = useState(false);

  useEffect(() => {
    if (!open || lightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, lightboxOpen, saving, onClose]);

  if (!open) return null;

  const resetCapture = () => {
    setPreviewUrl('');
    setArchivePhotoDataUrl('');
    setLightboxOpen(false);
    setError('');
    setSceneSummary('');
    setDetectedProducts([]);
    setTicketResult(null);
    setShowMoreTicketData(false);
  };

  const handleSwitchMode = (nextMode: VisionModalMode) => {
    if (nextMode === mode) return;
    resetCapture();
    onModeChange(nextMode);
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError('');
    setAnalyzing(true);
    setDetectedProducts([]);
    setTicketResult(null);
    setSceneSummary('');
    setShowMoreTicketData(false);

    try {
      const [compressed, archiveUrl] = await Promise.all([
        compressImageFileForVision(
          file,
          mode === 'ticket' ? 1600 : 1350,
          mode === 'ticket' ? 0.88 : 0.82
        ),
        mode === 'ticket' ? compressImageForReceiptArchive(file) : Promise.resolve(''),
      ]);
      setPreviewUrl(compressed.previewUrl);
      setArchivePhotoDataUrl(archiveUrl);

      if (mode === 'photo') {
        const res = await authorizedFetch('/api/ai/vision-products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: compressed.base64,
            mediaType: compressed.mediaType,
            contextHint,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo analizar la foto.');
        }
        setSceneSummary(data.sceneSummary || '');
        setDetectedProducts(Array.isArray(data.products) ? data.products : []);
        if (!data.products || data.products.length === 0) {
          setError('No he distinguido productos claros en esta foto. Prueba acercándote un poco más o con más luz.');
        }
      } else {
        const res = await authorizedFetch('/api/ai/vision-ticket', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: compressed.base64,
            mediaType: compressed.mediaType,
            knownProducts: inventory.slice(0, 120).map((i) => ({
              id: i.id,
              name: i.name,
              category: i.category,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo leer el ticket.');
        }
        setTicketResult(data as VisionTicketResult);
        if (!data.items || data.items.length === 0) {
          setError(
            'No se han podido leer líneas de producto, pero puedes guardar igualmente la foto y los datos del ticket en Tickets.'
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar la fotografía.');
    } finally {
      setAnalyzing(false);
    }
  };

  const updateDetected = (id: string, patch: Partial<VisionDetectedProduct>) => {
    setDetectedProducts((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, ...patch };
        if (patch.category) {
          next.group = HOME_CAT_SET.has(patch.category) ? 'hogar' : 'alimentacion';
        }
        return next;
      })
    );
  };

  const removeDetected = (id: string) => {
    setDetectedProducts((prev) => prev.filter((item) => item.id !== id));
  };

  const updateTicketItem = (id: string, patch: Partial<VisionTicketItem>) => {
    setTicketResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) => {
          if (item.id !== id) return item;
          const next = { ...item, ...patch };
          if (patch.category) {
            next.group = HOME_CAT_SET.has(patch.category) ? 'hogar' : 'alimentacion';
          }
          return next;
        }),
      };
    });
  };

  const removeTicketItem = (id: string) => {
    setTicketResult((prev) =>
      prev ? { ...prev, items: prev.items.filter((i) => i.id !== id) } : prev
    );
  };

  const handleConfirmSavePhoto = async () => {
    const selected = detectedProducts.filter((p) => p.selected && p.name.trim());
    if (selected.length === 0) {
      setError('Marca al menos un producto para guardarlo en tu casa.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await addMultipleInventoryItems(
        household,
        uid,
        selected.map((p) => ({
          name: p.name.trim(),
          category: p.category,
          group: p.group,
          quantity: p.quantity && p.quantity > 0 ? p.quantity : 1,
          unit: p.unit,
          location: p.location,
          minQuantity: 1,
          expiryDate: p.expiryDate || '',
          expiryType: p.expiryDate
            ? p.expiryType === 'ninguna'
              ? 'consumo_preferente'
              : p.expiryType
            : 'ninguna',
          notes: [p.brand ? `Marca: ${p.brand}` : '', p.notes].filter(Boolean).join(' · '),
        }))
      );
      onSaved(
        selected.length === 1
          ? `«${selected[0].name}» añadido a tu casa.`
          : `${selected.length} productos añadidos a tu casa desde la foto.`
      );
      resetCapture();
      onClose();
    } catch {
      setError('No se pudieron guardar los productos. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSaveTicket = async () => {
    if (!ticketResult) return;
    const selected = ticketResult.items.filter((i) => i.selected && i.matchedName.trim());
    if (selected.length === 0 && !saveTicketHistory) {
      setError('Marca al menos un producto o activa guardar el ticket en el historial.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await saveTicketProductsAndHistory(
        household,
        uid,
        inventory,
        selected.map((item) => ({
          matchedInventoryId: item.matchedInventoryId || undefined,
          name: item.matchedName.trim(),
          category: item.category,
          group: item.group,
          quantity: item.quantity > 0 ? item.quantity : 1,
          unit: item.unit,
          location: item.location,
          notes:
            item.lineTotal !== null
              ? `Ticket ${ticketResult.storeName || 'supermercado'} (${item.lineTotal.toFixed(2)} €)`
              : `Ticket ${ticketResult.storeName || 'supermercado'}`,
        })),
        {
          storeName: ticketResult.storeName,
          storeAddress: ticketResult.storeAddress,
          purchaseDate: ticketResult.purchaseDate,
          purchaseTime: ticketResult.purchaseTime,
          registerNumber: ticketResult.registerNumber,
          cashierName: ticketResult.cashierName,
          terminalId: ticketResult.terminalId,
          website: ticketResult.website,
          qrCodeText: ticketResult.qrCodeText,
          invoiceNumber: ticketResult.invoiceNumber,
          paymentMethod: ticketResult.paymentMethod,
          totalAmount: ticketResult.totalAmount,
          taxBreakdown: ticketResult.taxBreakdown,
          receiptPhotoDataUrl: archivePhotoDataUrl || undefined,
          saveToHistory: saveTicketHistory,
        }
      );

      if (selected.length === 0) {
        onSaved('Foto y datos del ticket guardados en Mi compra → Tickets.');
      } else {
        onSaved(
          `Ticket guardado: ${res.added} nuevos, ${res.updated} actualizados${saveTicketHistory ? ' y archivado con su foto en Tickets' : ''}.`
        );
      }
      resetCapture();
      onClose();
    } catch {
      setError('No se pudo guardar el ticket. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const selectedPhotoCount = detectedProducts.filter((p) => p.selected).length;
  const selectedTicketCount = ticketResult ? ticketResult.items.filter((i) => i.selected).length : 0;
  const extraTicketFieldsCount = countExtraTicketFields(ticketResult);
  const canSaveTicket = Boolean(ticketResult && (selectedTicketCount > 0 || saveTicketHistory));

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'photo' ? 'Añadir con una foto' : 'Leer ticket de compra'}
        onClick={(e) => {
          if (e.target === e.currentTarget && !saving) onClose();
        }}
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink/45 backdrop-blur-[2px] p-0 sm:p-4 animate-in fade-in duration-150"
      >
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-canvas border border-line shadow-[0_20px_50px_rgba(19,35,27,0.22)] animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-150">
          {/* Mobile grab handle */}
          <div className="sm:hidden flex justify-center bg-surface pt-2.5 pb-0.5 shrink-0" aria-hidden="true">
            <div className="h-1.5 w-10 rounded-full bg-line-strong" />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-line-subtle bg-surface px-4 py-3.5 sm:px-5 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <TomatitoAvatar size={38} />
              <h2 className="font-display text-lg sm:text-xl font-bold text-ink truncate">
                {mode === 'photo' ? 'Añadir con una foto' : 'Leer ticket de compra'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Cerrar"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-surface-muted hover:text-ink transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Mode Switcher */}
          <div className="border-b border-line-subtle bg-surface px-4 py-2.5 sm:px-5 shrink-0">
            <SegmentedControl<VisionModalMode>
              ariaLabel="Tipo de captura"
              value={mode}
              onChange={handleSwitchMode}
              fullWidthMobile
              className="w-full sm:w-full grid grid-cols-2"
              options={[
                { id: 'photo', label: 'Alimentos o nevera', shortLabel: 'Alimentos', icon: Camera },
                { id: 'ticket', label: 'Ticket de supermercado', shortLabel: 'Ticket', icon: ReceiptText },
              ]}
            />
          </div>

          {/* Hidden file inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileSelected}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileSelected}
            className="hidden"
          />

          {/* Scrollable body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-4">
            {!previewUrl && !analyzing && (
              <div className="rounded-2xl border border-line bg-surface p-5 space-y-4 shadow-[0_1px_2px_rgba(19,35,27,0.035)]">
                <p className="font-display text-base sm:text-lg font-bold text-ink">
                  {mode === 'photo'
                    ? 'Fotografía tu nevera, despensa o un envase'
                    : 'Fotografía el ticket completo y bien enfocado'}
                </p>

                {mode === 'photo' && (
                  <div>
                    <FieldLabel htmlFor="vision-context-hint" className="text-xs text-ink-secondary mb-1">
                      Ubicación de la foto (opcional)
                    </FieldLabel>
                    <FieldInput
                      id="vision-context-hint"
                      type="text"
                      value={contextHint}
                      onChange={(e) => setContextHint(e.target.value)}
                      placeholder="Ej.: Interior de la nevera, despensa..."
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Button
                    variant="primary"
                    size="lg"
                    fullWidth
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera className="h-5 w-5 shrink-0" />
                    <span>Hacer fotografía</span>
                  </Button>
                  <Button
                    variant="tonal"
                    size="lg"
                    fullWidth
                    onClick={() => galleryInputRef.current?.click()}
                  >
                    <ImagePlus className="h-5 w-5 shrink-0" />
                    <span>Elegir de la galería</span>
                  </Button>
                </div>
              </div>
            )}

            {previewUrl && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(19,35,27,0.035)]">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    aria-label="Ampliar fotografía"
                    className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-line cursor-pointer focus-visible:ring-3 focus-visible:ring-brand/25"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewUrl}
                      alt="Vista previa"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-ink/40 opacity-0 group-hover:opacity-100 transition-opacity">
                      <ZoomIn className="h-5 w-5 text-white" />
                    </span>
                  </button>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">
                      {analyzing
                        ? 'Analizando la imagen...'
                        : mode === 'photo'
                          ? `${detectedProducts.length} ${detectedProducts.length === 1 ? 'producto encontrado' : 'productos encontrados'}`
                          : `${ticketResult?.storeName || 'Ticket leído'} · ${ticketResult?.items.length || 0} productos`}
                    </p>
                    {!analyzing && (
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline cursor-pointer"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                        Ampliar foto
                      </button>
                    )}
                    {sceneSummary && !analyzing && (
                      <p className="text-xs text-ink-secondary line-clamp-1 mt-0.5">{sceneSummary}</p>
                    )}
                  </div>
                </div>
                {!analyzing && (
                  <Button variant="secondary" size="sm" onClick={resetCapture}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Otra foto</span>
                  </Button>
                )}
              </div>
            )}

            {analyzing && (
              <div
                aria-busy="true"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-line bg-surface py-10 px-4 text-center"
              >
                <Loader2 className="h-7 w-7 animate-spin text-brand" />
                <p className="text-base font-semibold text-ink">
                  {mode === 'photo'
                    ? 'Identificando productos...'
                    : 'Extrayendo productos y datos del ticket...'}
                </p>
              </div>
            )}

            {error && <StatusBanner tone="danger">{error}</StatusBanner>}

            {/* PHOTO RESULTS: Editable review */}
            {mode === 'photo' && !analyzing && detectedProducts.length > 0 && (
              <div className="space-y-3">
                {detectedProducts.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-2xl border bg-surface p-3.5 space-y-3 transition-[border-color,opacity] duration-150 ${
                      item.selected ? 'border-brand-line' : 'border-line opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) => updateDetected(item.id, { selected: e.target.checked })}
                          className="h-5 w-5 accent-brand rounded shrink-0 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateDetected(item.id, { name: e.target.value })}
                          className={`${COMPACT_FIELD_CLASS} font-bold`}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => removeDetected(item.id)}
                        aria-label="Quitar producto"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-danger hover:bg-danger-soft transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                      <span>
                        {item.quantitySource === 'leido'
                          ? 'Cantidad leída'
                          : item.quantitySource === 'estimado'
                            ? 'Cantidad estimada'
                            : 'Sin cantidad legible'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {item.expirySource === 'leido' && item.expiryDate
                          ? `Caducidad: ${item.expiryDate}`
                          : 'Caducidad no visible'}
                      </span>
                      {item.brand && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.brand}</span>
                        </>
                      )}
                      {item.confidence === 'baja' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-warning-ink">Revisar</span>
                        </>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Cantidad
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          value={item.quantity ?? ''}
                          placeholder="1"
                          onChange={(e) =>
                            updateDetected(item.id, {
                              quantity: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className={`${COMPACT_FIELD_CLASS} px-2.5 tabular-nums`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Unidad
                        </label>
                        <select
                          value={item.unit}
                          onChange={(e) =>
                            updateDetected(item.id, { unit: e.target.value as UnitType })
                          }
                          className={COMPACT_SELECT_CLASS}
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Ubicación
                        </label>
                        <select
                          value={item.location}
                          onChange={(e) =>
                            updateDetected(item.id, { location: e.target.value as StorageLocation })
                          }
                          className={COMPACT_SELECT_CLASS}
                        >
                          {LOCATIONS.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Categoría
                        </label>
                        <select
                          value={item.category}
                          onChange={(e) =>
                            updateDetected(item.id, { category: e.target.value as ProductCategory })
                          }
                          className={COMPACT_SELECT_CLASS}
                        >
                          {ALL_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Fecha de caducidad (opcional)
                        </label>
                        <input
                          type="date"
                          value={item.expiryDate}
                          onChange={(e) =>
                            updateDetected(item.id, {
                              expiryDate: e.target.value,
                              expiryType: e.target.value
                                ? item.expiryType === 'ninguna'
                                  ? 'consumo_preferente'
                                  : item.expiryType
                                : 'ninguna',
                            })
                          }
                          className={`${COMPACT_FIELD_CLASS} px-2.5 tabular-nums`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Nota (opcional)
                        </label>
                        <input
                          type="text"
                          value={item.notes}
                          onChange={(e) => updateDetected(item.id, { notes: e.target.value })}
                          placeholder="Marca, envase abierto..."
                          className={`${COMPACT_FIELD_CLASS} px-2.5`}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* TICKET RESULTS: Essential fields + progressive disclosure "Mostrar más" */}
            {mode === 'ticket' && !analyzing && ticketResult && (
              <div className="space-y-3">
                {/* Compact Essential Ticket Summary */}
                <div className="rounded-2xl border border-line bg-surface p-4 space-y-3 shadow-[0_1px_2px_rgba(19,35,27,0.035)]">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                        Supermercado
                      </label>
                      <input
                        type="text"
                        value={ticketResult.storeName}
                        onChange={(e) =>
                          setTicketResult((prev) =>
                            prev ? { ...prev, storeName: e.target.value } : prev
                          )
                        }
                        placeholder="Nombre del comercio"
                        className={`${COMPACT_FIELD_CLASS} font-semibold`}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                        Fecha
                      </label>
                      <input
                        type="date"
                        value={ticketResult.purchaseDate}
                        onChange={(e) =>
                          setTicketResult((prev) =>
                            prev ? { ...prev, purchaseDate: e.target.value } : prev
                          )
                        }
                        className={`${COMPACT_FIELD_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                        Total (€)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={ticketResult.totalAmount ?? ''}
                        placeholder="No legible"
                        onChange={(e) =>
                          setTicketResult((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  totalAmount: e.target.value ? Number(e.target.value) : null,
                                }
                              : prev
                          )
                        }
                        className={`${COMPACT_FIELD_CLASS} font-semibold tabular-nums`}
                      />
                    </div>
                  </div>

                  {/* Progressive Disclosure Toggle */}
                  <div className="border-t border-line-subtle pt-2.5">
                    <button
                      type="button"
                      onClick={() => setShowMoreTicketData((v) => !v)}
                      aria-expanded={showMoreTicketData}
                      className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-semibold text-brand hover:underline cursor-pointer"
                    >
                      {showMoreTicketData ? (
                        <>
                          <ChevronUp className="h-4 w-4" />
                          <span>Mostrar menos</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-4 w-4" />
                          <span>
                            Mostrar más
                            {extraTicketFieldsCount > 0 ? ` (${extraTicketFieldsCount} datos del ticket)` : ''}
                          </span>
                        </>
                      )}
                    </button>

                    {showMoreTicketData && (
                      <div className="mt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Dirección
                            </label>
                            <input
                              type="text"
                              value={ticketResult.storeAddress}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, storeAddress: e.target.value } : prev
                                )
                              }
                              placeholder="No indicada"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Hora
                            </label>
                            <input
                              type="text"
                              value={ticketResult.purchaseTime}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, purchaseTime: e.target.value } : prev
                                )
                              }
                              placeholder="HH:MM"
                              className={`${COMPACT_FIELD_CLASS} tabular-nums`}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Caja
                            </label>
                            <input
                              type="text"
                              value={ticketResult.registerNumber}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, registerNumber: e.target.value } : prev
                                )
                              }
                              placeholder="No indicada"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Vendedor / Cajero
                            </label>
                            <input
                              type="text"
                              value={ticketResult.cashierName}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, cashierName: e.target.value } : prev
                                )
                              }
                              placeholder="No indicado"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Terminal
                            </label>
                            <input
                              type="text"
                              value={ticketResult.terminalId}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, terminalId: e.target.value } : prev
                                )
                              }
                              placeholder="No indicado"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Página web
                            </label>
                            <input
                              type="text"
                              value={ticketResult.website}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, website: e.target.value } : prev
                                )
                              }
                              placeholder="No indicada"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Forma de pago
                            </label>
                            <input
                              type="text"
                              value={ticketResult.paymentMethod}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, paymentMethod: e.target.value } : prev
                                )
                              }
                              placeholder="No indicada"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Nº ticket / factura
                            </label>
                            <input
                              type="text"
                              value={ticketResult.invoiceNumber}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, invoiceNumber: e.target.value } : prev
                                )
                              }
                              placeholder="No indicado"
                              className={`${COMPACT_FIELD_CLASS} tabular-nums`}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                              Código QR
                            </label>
                            <input
                              type="text"
                              value={ticketResult.qrCodeText}
                              onChange={(e) =>
                                setTicketResult((prev) =>
                                  prev ? { ...prev, qrCodeText: e.target.value } : prev
                                )
                              }
                              placeholder="Sin QR legible"
                              className={COMPACT_FIELD_CLASS}
                            />
                          </div>
                        </div>

                        {/* Tax Breakdown (Base / %IVA / IVA) */}
                        {ticketResult.taxBreakdown.length > 0 && (
                          <div className="rounded-xl bg-surface-subtle border border-line-subtle p-3">
                            <p className="text-xs font-semibold text-ink-secondary mb-2">
                              Desglose de IVA
                            </p>
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs text-left tabular-nums">
                                <thead>
                                  <tr className="border-b border-line text-ink-muted">
                                    <th className="py-1.5 pr-3 font-semibold">% IVA</th>
                                    <th className="py-1.5 pr-3 font-semibold">Base</th>
                                    <th className="py-1.5 font-semibold">IVA</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-line-subtle text-ink">
                                  {ticketResult.taxBreakdown.map((tax, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 pr-3 font-medium">
                                        {tax.ratePercent !== null ? `${tax.ratePercent}%` : '—'}
                                      </td>
                                      <td className="py-1.5 pr-3">
                                        {tax.baseAmount !== null ? `${tax.baseAmount.toFixed(2)} €` : '—'}
                                      </td>
                                      <td className="py-1.5">
                                        {tax.vatAmount !== null ? `${tax.vatAmount.toFixed(2)} €` : '—'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <label className="flex items-center gap-2.5 rounded-2xl border border-brand-line bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveTicketHistory}
                    onChange={(e) => setSaveTicketHistory(e.target.checked)}
                    className="h-5 w-5 accent-brand rounded cursor-pointer"
                  />
                  <span>Guardar foto y datos del ticket en Tickets</span>
                </label>

                {ticketResult.items.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-3.5 space-y-2.5 transition-[border-color,background-color,opacity] duration-150 ${
                      item.needsReview
                        ? 'border-warning-line bg-warning-soft'
                        : item.selected
                          ? 'border-brand-line bg-surface'
                          : 'border-line bg-surface opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            updateTicketItem(item.id, { selected: e.target.checked })
                          }
                          className="h-5 w-5 accent-brand rounded shrink-0 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={item.matchedName}
                          onChange={(e) =>
                            updateTicketItem(item.id, { matchedName: e.target.value })
                          }
                          className={`${COMPACT_FIELD_CLASS} bg-surface font-bold`}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => removeTicketItem(item.id)}
                        aria-label="Quitar línea"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-danger hover:bg-danger-soft transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                      <span>«{item.rawLabel}»</span>
                      {item.lineTotal !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <strong className="text-ink tabular-nums">
                            {item.lineTotal.toFixed(2)} €
                          </strong>
                        </>
                      )}
                      {item.matchedInventoryId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-brand">
                            Se sumará a tu inventario
                          </span>
                        </>
                      )}
                      {item.needsReview && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-warning-ink">Revisar</span>
                        </>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Cantidad
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          value={item.quantity}
                          onChange={(e) =>
                            updateTicketItem(item.id, {
                              quantity: Math.max(0.1, Number(e.target.value) || 1),
                            })
                          }
                          className={`${COMPACT_FIELD_CLASS} bg-surface px-2.5 tabular-nums`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Unidad
                        </label>
                        <select
                          value={item.unit}
                          onChange={(e) =>
                            updateTicketItem(item.id, { unit: e.target.value as UnitType })
                          }
                          className={`${COMPACT_SELECT_CLASS} bg-surface`}
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Ubicación
                        </label>
                        <select
                          value={item.location}
                          onChange={(e) =>
                            updateTicketItem(item.id, {
                              location: e.target.value as StorageLocation,
                            })
                          }
                          className={`${COMPACT_SELECT_CLASS} bg-surface`}
                        >
                          {LOCATIONS.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-ink-secondary mb-1">
                          Categoría
                        </label>
                        <select
                          value={item.category}
                          onChange={(e) =>
                            updateTicketItem(item.id, {
                              category: e.target.value as ProductCategory,
                            })
                          }
                          className={`${COMPACT_SELECT_CLASS} bg-surface`}
                        >
                          {ALL_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          {((mode === 'photo' && detectedProducts.length > 0) ||
            (mode === 'ticket' && ticketResult)) &&
            !analyzing && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 border-t border-line-subtle bg-surface px-4 py-3.5 sm:px-5 shrink-0">
                <Button variant="secondary" onClick={onClose} disabled={saving}>
                  Cancelar
                </Button>
                <Button
                  variant="primary"
                  disabled={
                    saving ||
                    (mode === 'photo' ? selectedPhotoCount === 0 : !canSaveTicket)
                  }
                  onClick={mode === 'photo' ? handleConfirmSavePhoto : handleConfirmSaveTicket}
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <>
                      <Check className="h-4 w-4" />
                      <span>
                        {mode === 'photo'
                          ? `Sí, guardar (${selectedPhotoCount})`
                          : selectedTicketCount > 0
                            ? `Guardar ticket (${selectedTicketCount})`
                            : 'Archivar foto del ticket'}
                      </span>
                    </>
                  )}
                </Button>
              </div>
            )}
        </div>
      </div>

      <ReceiptPhotoLightbox
        open={lightboxOpen}
        imageUrl={previewUrl}
        storeName={ticketResult?.storeName || (mode === 'photo' ? 'Fotografía' : 'Ticket de compra')}
        purchaseDate={ticketResult?.purchaseDate || ''}
        purchaseTime={ticketResult?.purchaseTime}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
}
