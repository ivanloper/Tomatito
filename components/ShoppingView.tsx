'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import {
  Plus,
  Minus,
  Check,
  Trash2,
  RefreshCw,
  ShoppingBasket,
  History,
  X,
  CheckCircle2,
  Store,
  ReceiptText,
  ChevronDown,
  ChevronUp,
  ZoomIn,
  Loader2,
  ExternalLink,
  Camera,
  Calendar,
} from 'lucide-react';
import {
  Household,
  InventoryItem,
  PurchaseHistory,
  SHOPPING_CATEGORIES,
  ShoppingCategory,
  ShoppingItem,
  UNITS,
  UnitType,
  VisionTicketResult,
  formatSpanishDate,
  isScannedTicketRecord,
} from '@/lib/types';
import {
  attachReceiptPhotoAndMetadataToPurchase,
  confirmPurchasedItemAndSyncInventory,
  deletePurchaseHistoryEntry,
  deleteShoppingItem,
  finishShoppingTripAndArchive,
  getReceiptPhoto,
  syncLowStockToShoppingList,
  updateShoppingItem,
  upsertShoppingItems,
} from '@/lib/household-service';
import { getFoodIconImage } from '@/lib/food-icon';
import { authorizedFetch } from '@/lib/authorized-fetch';
import {
  compressImageFileForVision,
  compressImageForReceiptArchive,
} from '@/lib/image-compress';
import { ReceiptPhotoLightbox } from './ReceiptPhotoLightbox';
import {
  Button,
  EmptyState,
  FieldInput,
  FieldLabel,
  FieldSelect,
  ModalShell,
  PageHeader,
  SegmentedControl,
  SurfaceCard,
} from './ui/primitives';

interface ShoppingViewProps {
  household: Household;
  uid: string;
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  purchaseHistory: PurchaseHistory[];
  onOpenTicketReader?: () => void;
  onNotify: (msg: string) => void;
}

function formatWebsiteHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

function formatEur(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  return `${amount.toFixed(2).replace('.', ',')} €`;
}

function extractStoreFromNotes(notes?: string): string {
  if (!notes) return '';
  const match = notes.match(/^Ticket:\s*([^·]+)/i);
  if (!match) return '';
  const candidate = match[1].trim();
  return candidate.toLowerCase() === 'supermercado' ? '' : candidate;
}

export function ShoppingView({
  household,
  uid,
  inventory,
  shoppingList,
  purchaseHistory,
  onOpenTicketReader,
  onNotify,
}: ShoppingViewProps) {
  const [subTab, setSubTab] = useState<'lista' | 'tickets' | 'validadas'>('lista');
  const [supermarketMode, setSupermarketMode] = useState(false);

  // Add manual item
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<ShoppingCategory>('Despensa');
  const [newQty, setNewQty] = useState(1);
  const [newUnit, setNewUnit] = useState<UnitType>('unidades');
  const [newNotes, setNewNotes] = useState('');

  // Confirm purchase quantity -> sync to inventory modal
  const [confirmItem, setConfirmItem] = useState<ShoppingItem | null>(null);
  const [confirmQty, setConfirmQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [syncingMissing, setSyncingMissing] = useState(false);

  // Tickets & validated purchases state
  const [expandedTrips, setExpandedTrips] = useState<Record<string, boolean>>({});
  const [photoCache, setPhotoCache] = useState<Record<string, string>>({});
  const [loadingPhotoId, setLoadingPhotoId] = useState<string | null>(null);
  const [attachingTripId, setAttachingTripId] = useState<string | null>(null);
  const [confirmDeleteTripId, setConfirmDeleteTripId] = useState<string | null>(null);
  const fetchedPhotoIdsRef = useRef<Set<string>>(new Set());
  const attachTargetTripRef = useRef<PurchaseHistory | null>(null);
  const attachFileInputRef = useRef<HTMLInputElement | null>(null);

  const [lightboxState, setLightboxState] = useState<{
    open: boolean;
    imageUrl: string;
    storeName?: string;
    purchaseDate: string;
    purchaseTime?: string;
  }>({
    open: false,
    imageUrl: '',
    storeName: '',
    purchaseDate: '',
    purchaseTime: '',
  });

  const pendingItems = useMemo(
    () => shoppingList.filter((i) => !i.purchased),
    [shoppingList]
  );
  const purchasedItems = useMemo(
    () => shoppingList.filter((i) => i.purchased),
    [shoppingList]
  );

  // Exact count of low/out inventory items not yet pending in shopping list
  const missingInHomeCount = useMemo(() => {
    return inventory.filter((item) => {
      const isLowOrOut = item.quantity <= 0 || item.quantity <= item.minQuantity;
      if (!isLowOrOut) return false;
      const alreadyPending = shoppingList.some(
        (s) =>
          !s.purchased &&
          (s.inventoryItemId === item.id ||
            s.name.trim().toLowerCase() === item.name.trim().toLowerCase())
      );
      return !alreadyPending;
    }).length;
  }, [inventory, shoppingList]);

  const groupedPending = useMemo(() => {
    const groups: Array<{ category: ShoppingCategory; items: ShoppingItem[] }> = [];
    for (const cat of SHOPPING_CATEGORIES) {
      const matches = pendingItems
        .filter((i) => i.category === cat)
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));
      if (matches.length > 0) {
        groups.push({ category: cat, items: matches });
      }
    }
    return groups;
  }, [pendingItems]);

  const sortedHistory = useMemo(
    () =>
      purchaseHistory.slice().sort((a, b) => {
        const dateCmp = b.purchaseDate.localeCompare(a.purchaseDate);
        if (dateCmp !== 0) return dateCmp;
        return (b.purchaseTime || '').localeCompare(a.purchaseTime || '');
      }),
    [purchaseHistory]
  );

  const scannedTickets = useMemo(
    () => sortedHistory.filter((entry) => isScannedTicketRecord(entry)),
    [sortedHistory]
  );

  const validatedPurchases = useMemo(
    () => sortedHistory.filter((entry) => !isScannedTicketRecord(entry)),
    [sortedHistory]
  );

  const ticketPhotoIdsKey = useMemo(
    () =>
      scannedTickets
        .filter((t) => t.hasReceiptPhoto)
        .map((t) => t.id)
        .join(','),
    [scannedTickets]
  );

  // Preload dated receipt photo thumbnails whenever user opens the Tickets register
  useEffect(() => {
    if (subTab !== 'tickets' || !ticketPhotoIdsKey) return;
    const idsToLoad = ticketPhotoIdsKey
      .split(',')
      .filter((id) => id && !fetchedPhotoIdsRef.current.has(id));
    if (idsToLoad.length === 0) return;

    let cancelled = false;
    idsToLoad.forEach((id) => fetchedPhotoIdsRef.current.add(id));

    (async () => {
      const results = await Promise.allSettled(
        idsToLoad.map(async (id) => {
          const doc = await getReceiptPhoto(household.id, id);
          return { id, imageDataUrl: doc?.imageDataUrl || '' };
        })
      );
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.imageDataUrl) {
          updates[r.value.id] = r.value.imageDataUrl;
        }
      }
      if (Object.keys(updates).length > 0) {
        setPhotoCache((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [subTab, ticketPhotoIdsKey, household.id]);

  const handleSyncLowStock = async () => {
    setSyncingMissing(true);
    try {
      const { added, updated } = await syncLowStockToShoppingList(
        household,
        uid,
        inventory,
        shoppingList
      );
      if (added === 0 && updated === 0) {
        onNotify('Todo lo que falta en casa ya está en tu lista.');
      } else {
        onNotify(
          added === 1
            ? 'Se ha añadido 1 producto que faltaba en casa.'
            : `Se han añadido ${added} productos que faltaban en casa.`
        );
      }
    } catch {
      onNotify('No se pudo sincronizar lo que falta en casa. Inténtalo de nuevo.');
    } finally {
      setSyncingMissing(false);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await upsertShoppingItems(household, uid, shoppingList, [
        {
          name: newName.trim(),
          category: newCategory,
          quantity: newQty,
          unit: newUnit,
          source: 'manual',
          notes: newNotes.trim(),
        },
      ]);
      setNewName('');
      setNewQty(1);
      setNewNotes('');
      setShowAddForm(false);
      onNotify('Producto añadido a tu lista.');
    } catch {
      onNotify('No se pudo añadir el producto a tu lista. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const openBuyConfirmation = (item: ShoppingItem) => {
    setConfirmItem(item);
    setConfirmQty(item.quantity);
  };

  const handleConfirmPurchase = async () => {
    if (!confirmItem) return;
    setBusy(true);
    try {
      await confirmPurchasedItemAndSyncInventory(
        household,
        uid,
        confirmItem,
        confirmQty,
        inventory
      );
      onNotify(
        `«${confirmItem.name}» sumado a tu casa (+${confirmQty} ${confirmItem.unit}).`
      );
      setConfirmItem(null);
    } catch {
      onNotify('No se pudo registrar la compra ahora mismo. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const handleUndoPurchased = async (item: ShoppingItem) => {
    try {
      await updateShoppingItem(household.id, item.id, { purchased: false });
    } catch {
      onNotify('No se pudo deshacer este producto ahora mismo. Inténtalo de nuevo.');
    }
  };

  const handleFinishTrip = async () => {
    if (purchasedItems.length === 0) return;
    setBusy(true);
    try {
      await finishShoppingTripAndArchive(
        household,
        uid,
        purchasedItems,
        `Compra completada (${purchasedItems.length} productos)`
      );
      setSupermarketMode(false);
      onNotify('Compra archivada en Compras validadas.');
    } catch {
      onNotify('No se pudo archivar la compra ahora mismo. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenReceiptPhoto = async (trip: PurchaseHistory) => {
    const cached = photoCache[trip.id];
    const storeTitle =
      trip.storeName?.trim() || extractStoreFromNotes(trip.notes) || 'Ticket de compra';

    if (cached) {
      setLightboxState({
        open: true,
        imageUrl: cached,
        storeName: storeTitle,
        purchaseDate: trip.purchaseDate,
        purchaseTime: trip.purchaseTime,
      });
      return;
    }

    setLoadingPhotoId(trip.id);
    try {
      const doc = await getReceiptPhoto(household.id, trip.id);
      if (!doc || !doc.imageDataUrl) {
        onNotify('No se encontró la fotografía guardada de este ticket.');
        return;
      }
      fetchedPhotoIdsRef.current.add(trip.id);
      setPhotoCache((prev) => ({ ...prev, [trip.id]: doc.imageDataUrl }));
      setLightboxState({
        open: true,
        imageUrl: doc.imageDataUrl,
        storeName: storeTitle || doc.storeName || 'Ticket de compra',
        purchaseDate: trip.purchaseDate || doc.purchaseDate,
        purchaseTime: trip.purchaseTime,
      });
    } catch {
      onNotify('No se pudo cargar la foto del ticket ahora mismo.');
    } finally {
      setLoadingPhotoId(null);
    }
  };

  const triggerAttachPhotoForTrip = (trip: PurchaseHistory) => {
    attachTargetTripRef.current = trip;
    attachFileInputRef.current?.click();
  };

  const handleAttachPhotoFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const targetTrip = attachTargetTripRef.current;
    if (!file || !targetTrip) return;

    setAttachingTripId(targetTrip.id);
    try {
      const [compressed, archiveUrl] = await Promise.all([
        compressImageFileForVision(file, 1600, 0.88),
        compressImageForReceiptArchive(file),
      ]);

      let extracted: Partial<VisionTicketResult> = {};
      try {
        const res = await authorizedFetch('/api/ai/vision-ticket', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: compressed.base64,
            mediaType: compressed.mediaType,
            knownProducts: inventory.slice(0, 80).map((i) => ({
              id: i.id,
              name: i.name,
              category: i.category,
            })),
          }),
        });
        if (res.ok) {
          extracted = (await res.json()) as VisionTicketResult;
        }
      } catch {
        // Even if OCR partially fails, still persist the receipt photo
      }

      await attachReceiptPhotoAndMetadataToPurchase(household, uid, targetTrip.id, {
        storeName:
          extracted.storeName?.trim() ||
          targetTrip.storeName?.trim() ||
          extractStoreFromNotes(targetTrip.notes) ||
          '',
        storeAddress: extracted.storeAddress?.trim() || targetTrip.storeAddress || '',
        purchaseDate:
          extracted.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(extracted.purchaseDate)
            ? extracted.purchaseDate
            : targetTrip.purchaseDate,
        purchaseTime: extracted.purchaseTime?.trim() || targetTrip.purchaseTime || '',
        registerNumber: extracted.registerNumber?.trim() || targetTrip.registerNumber || '',
        cashierName: extracted.cashierName?.trim() || targetTrip.cashierName || '',
        terminalId: extracted.terminalId?.trim() || targetTrip.terminalId || '',
        website: extracted.website?.trim() || targetTrip.website || '',
        qrCodeText: extracted.qrCodeText?.trim() || targetTrip.qrCodeText || '',
        invoiceNumber: extracted.invoiceNumber?.trim() || targetTrip.invoiceNumber || '',
        paymentMethod: extracted.paymentMethod?.trim() || targetTrip.paymentMethod || '',
        totalAmount:
          typeof extracted.totalAmount === 'number'
            ? extracted.totalAmount
            : (targetTrip.totalAmount ?? null),
        taxBreakdown:
          Array.isArray(extracted.taxBreakdown) && extracted.taxBreakdown.length > 0
            ? extracted.taxBreakdown
            : targetTrip.taxBreakdown || [],
        receiptPhotoDataUrl: archiveUrl,
      });

      fetchedPhotoIdsRef.current.add(targetTrip.id);
      setPhotoCache((prev) => ({ ...prev, [targetTrip.id]: archiveUrl }));
      onNotify('Foto y datos del ticket guardados correctamente.');
    } catch {
      onNotify('No se pudo guardar la foto del ticket. Inténtalo de nuevo.');
    } finally {
      setAttachingTripId(null);
      attachTargetTripRef.current = null;
    }
  };

  const handleDeleteTrip = async (trip: PurchaseHistory) => {
    setBusy(true);
    try {
      await deletePurchaseHistoryEntry(household.id, trip.id, trip.hasReceiptPhoto);
      setConfirmDeleteTripId(null);
      onNotify(
        isScannedTicketRecord(trip)
          ? 'Ticket eliminado del registro.'
          : 'Compra validada eliminada.'
      );
    } catch {
      onNotify('No se pudo eliminar este registro ahora mismo. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const toggleTripDetails = (tripId: string) => {
    setExpandedTrips((prev) => ({ ...prev, [tripId]: !prev[tripId] }));
  };

  const sourceLabel = (source: ShoppingItem['source']) => {
    if (source === 'inventario') return 'Falta en casa';
    if (source === 'receta') return 'Para recetas';
    return 'Añadido a mano';
  };

  const previewNewIcon = getFoodIconImage(newName || newCategory, newCategory);

  return (
    <div className="space-y-6">
      {/* Hidden input for attaching/updating receipt photo on existing ticket records */}
      <input
        ref={attachFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleAttachPhotoFileSelected}
        className="hidden"
      />

      {/* Header & 3-way Section Switcher */}
      <PageHeader
        title="Mi compra"
        actions={
          <SegmentedControl
            ariaLabel="Secciones de compra"
            value={subTab}
            onChange={setSubTab}
            options={[
              {
                id: 'lista',
                label: 'Lista',
                icon: ShoppingBasket,
                count: pendingItems.length,
              },
              {
                id: 'tickets',
                label: 'Tickets',
                icon: ReceiptText,
                count: scannedTickets.length,
              },
              {
                id: 'validadas',
                label: 'Compras validadas',
                shortLabel: 'Validadas',
                icon: History,
                count: validatedPurchases.length,
              },
            ]}
          />
        }
      />

      {/* TAB 1: ACTIVE SHOPPING LIST */}
      {subTab === 'lista' && (
        <div className="space-y-6">
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button variant="primary" onClick={() => setShowAddForm((v) => !v)}>
                <Plus className="h-4 w-4 shrink-0" />
                <span>Añadir producto</span>
              </Button>

              <Button
                variant={missingInHomeCount > 0 ? 'tonal' : 'secondary'}
                disabled={syncingMissing}
                onClick={handleSyncLowStock}
              >
                <RefreshCw
                  className={`h-4 w-4 shrink-0 ${syncingMissing ? 'animate-spin' : ''}`}
                />
                <span>
                  Traer lo que falta en casa
                  {missingInHomeCount > 0 ? ` (${missingInHomeCount})` : ''}
                </span>
              </Button>

              {onOpenTicketReader && (
                <Button variant="secondary" onClick={onOpenTicketReader}>
                  <ReceiptText className="h-4 w-4 shrink-0 text-brand" />
                  <span>Escanear ticket</span>
                </Button>
              )}
            </div>

            {pendingItems.length > 0 && (
              <button
                type="button"
                onClick={() => setSupermarketMode((v) => !v)}
                aria-pressed={supermarketMode}
                className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] whitespace-nowrap cursor-pointer ${
                  supermarketMode
                    ? 'bg-navy text-white hover:bg-navy-hover'
                    : 'border border-line-strong bg-surface text-navy hover:bg-surface-subtle'
                }`}
              >
                <Store className="h-4 w-4 shrink-0" />
                <span>{supermarketMode ? 'Salir de modo súper' : 'Modo supermercado'}</span>
              </button>
            )}
          </div>

          {/* Inline Manual Add Form */}
          {showAddForm && (
            <SurfaceCard as="form" padding="md" className="space-y-4" onSubmit={handleAddManual}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
                    <Image
                      src={previewNewIcon.src}
                      alt={previewNewIcon.label}
                      width={40}
                      height={40}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <h2 className="font-display text-base font-bold text-ink">Añadir a la lista</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  aria-label="Cerrar formulario"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5">
                  <FieldLabel className="text-xs mb-1">Producto *</FieldLabel>
                  <FieldInput
                    type="text"
                    required
                    maxLength={100}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Ej: Aceite de oliva, Leche..."
                  />
                </div>
                <div className="sm:col-span-3">
                  <FieldLabel className="text-xs mb-1">Sección</FieldLabel>
                  <FieldSelect
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as ShoppingCategory)}
                  >
                    {SHOPPING_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </FieldSelect>
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel className="text-xs mb-1">Cantidad</FieldLabel>
                  <FieldInput
                    type="number"
                    inputMode="decimal"
                    min={0.1}
                    max={100000}
                    step="any"
                    required
                    value={newQty}
                    onChange={(e) => setNewQty(Number(e.target.value))}
                    className="tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel className="text-xs mb-1">Unidad</FieldLabel>
                  <FieldSelect
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value as UnitType)}
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </FieldSelect>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <FieldInput
                  type="text"
                  maxLength={200}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Nota opcional (marca, sin lactosa...)"
                  aria-label="Nota opcional"
                  className="flex-1"
                />
                <Button type="submit" variant="primary" disabled={busy}>
                  Guardar en la lista
                </Button>
              </div>
            </SurfaceCard>
          )}

          {/* Active List */}
          {pendingItems.length === 0 && purchasedItems.length === 0 ? (
            <EmptyState
              icon={<ShoppingBasket className="h-6 w-6" />}
              title="La lista de la compra está vacía"
              description="Añade productos a mano o trae automáticamente los que están bajos o agotados en tu casa."
              actions={
                missingInHomeCount > 0 ? (
                  <Button
                    variant="primary"
                    disabled={syncingMissing}
                    onClick={handleSyncLowStock}
                  >
                    <RefreshCw className={`h-4 w-4 ${syncingMissing ? 'animate-spin' : ''}`} />
                    <span>Traer lo que falta en casa ({missingInHomeCount})</span>
                  </Button>
                ) : (
                  <Button variant="tonal" onClick={() => setShowAddForm(true)}>
                    <Plus className="h-4 w-4" />
                    <span>Añadir primer producto</span>
                  </Button>
                )
              }
            />
          ) : (
            <div className="space-y-6">
              {supermarketMode && (
                <div className="rounded-2xl bg-navy text-white px-5 py-3.5 text-sm sm:text-[15px] font-medium">
                  Modo supermercado activo · Pulsa cada producto cuando lo metas en el carro para sumarlo a tu casa.
                </div>
              )}

              {groupedPending.map(({ category, items }) => (
                <section key={category} className="space-y-2">
                  <h2 className="font-display text-base sm:text-lg font-extrabold text-navy px-1">
                    {category}
                  </h2>

                  {supermarketMode ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {items.map((item) => {
                        const foodIcon = getFoodIconImage(item.name, item.category);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => openBuyConfirmation(item)}
                            className="min-h-[92px] rounded-2xl bg-surface border-2 border-line-strong p-4 sm:p-5 text-left flex items-center justify-between gap-3.5 hover:border-brand active:scale-[0.98] transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] cursor-pointer"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
                                <Image
                                  src={foodIcon.src}
                                  alt={foodIcon.label}
                                  width={56}
                                  height={56}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="font-display text-lg sm:text-xl font-extrabold text-navy break-words line-clamp-2 leading-snug">
                                  {item.name}
                                </p>
                                <p className="text-sm sm:text-base font-semibold text-brand tabular-nums mt-0.5 truncate">
                                  {item.quantity} {item.unit}
                                  {item.notes ? ` · ${item.notes}` : ''}
                                </p>
                              </div>
                            </div>
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-brand bg-brand-soft/60 text-brand">
                              <Check className="h-6 w-6" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <SurfaceCard padding="none" className="divide-y divide-line-subtle overflow-hidden">
                      {items.map((item) => {
                        const foodIcon = getFoodIconImage(item.name, item.category);
                        return (
                          <div
                            key={item.id}
                            className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-hover/40 transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <button
                                type="button"
                                onClick={() => openBuyConfirmation(item)}
                                aria-label={`Marcar ${item.name} como comprado`}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-brand/50 bg-surface-subtle text-brand hover:bg-brand hover:border-brand hover:text-white active:scale-[0.94] transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] cursor-pointer"
                              >
                                <Check className="h-5 w-5" />
                              </button>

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

                              <div className="min-w-0">
                                <p className="font-display text-base sm:text-lg font-extrabold text-ink leading-snug break-words">
                                  {item.name}
                                </p>
                                <p className="text-sm text-ink-secondary break-words">
                                  <span className="font-semibold text-navy tabular-nums">
                                    {item.quantity} {item.unit}
                                  </span>{' '}
                                  · {sourceLabel(item.source)}
                                  {item.notes ? ` · ${item.notes}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  void updateShoppingItem(household.id, item.id, {
                                    quantity: Math.max(1, item.quantity - 1),
                                  }).catch(() => {
                                    onNotify('No se pudo actualizar la cantidad ahora mismo.');
                                  });
                                }}
                                aria-label="Restar cantidad"
                                className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface-subtle text-ink hover:bg-brand-soft hover:text-brand-ink hover:border-brand-line active:scale-[0.94] transition-[transform,background-color,border-color,color] duration-150 cursor-pointer"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void updateShoppingItem(household.id, item.id, {
                                    quantity: item.quantity + 1,
                                  }).catch(() => {
                                    onNotify('No se pudo actualizar la cantidad ahora mismo.');
                                  });
                                }}
                                aria-label="Sumar cantidad"
                                className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface-subtle text-ink hover:bg-brand-soft hover:text-brand-ink hover:border-brand-line active:scale-[0.94] transition-[transform,background-color,border-color,color] duration-150 cursor-pointer"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void deleteShoppingItem(household.id, item.id).catch(() => {
                                    onNotify('No se pudo eliminar este producto de la lista.');
                                  });
                                }}
                                aria-label={`Eliminar ${item.name}`}
                                className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-secondary hover:bg-danger-soft hover:text-danger active:scale-[0.94] transition-[transform,background-color,color] duration-150 cursor-pointer"
                              >
                                <Trash2 className="h-5 w-5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </SurfaceCard>
                  )}
                </section>
              ))}

              {/* Purchased Section (Validated from shopping list) */}
              {purchasedItems.length > 0 && (
                <section className="rounded-2xl bg-brand-soft border border-brand-line p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="font-display text-lg font-bold text-brand-ink tabular-nums">
                      Ya comprados ({purchasedItems.length})
                    </h2>
                    <Button variant="primary" disabled={busy} onClick={handleFinishTrip}>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Finalizar compra y archivar</span>
                    </Button>
                  </div>

                  <div className="divide-y divide-brand/10 rounded-xl bg-surface/90 px-4">
                    {purchasedItems.map((item) => {
                      const foodIcon = getFoodIconImage(item.name, item.category);
                      return (
                        <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-subtle opacity-75">
                              <Image
                                src={foodIcon.src}
                                alt={foodIcon.label}
                                width={40}
                                height={40}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="text-base font-semibold text-ink-secondary line-through truncate">
                                {item.name}
                              </p>
                              <p className="text-xs text-ink-muted tabular-nums">
                                {item.quantity} {item.unit} · Sumado a tu casa
                              </p>
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleUndoPurchased(item)}
                            className="text-brand hover:bg-brand-soft hover:text-brand-ink"
                          >
                            Deshacer
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DEDICATED SCANNED RECEIPTS & PHOTOS REGISTER */}
      {subTab === 'tickets' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-ink">
                Registro de fotos de tickets
              </h2>
              <p className="text-sm text-ink-muted">
                Todos tus tickets escaneados con fecha, foto ampliable y datos fiscales.
              </p>
            </div>
            {onOpenTicketReader && (
              <Button variant="primary" onClick={onOpenTicketReader} className="self-start sm:self-auto">
                <Camera className="h-4 w-4 shrink-0" />
                <span>Escanear y guardar ticket</span>
              </Button>
            )}
          </div>

          {scannedTickets.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="h-6 w-6" />}
              title="Todavía no has guardado ningún ticket"
              description="Haz una foto de tu ticket de compra para archivarla fechada y extraer los datos del supermercado y el IVA."
              actions={
                onOpenTicketReader ? (
                  <Button variant="tonal" onClick={onOpenTicketReader}>
                    <ReceiptText className="h-4 w-4" />
                    <span>Fotografiar primer ticket</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-3">
              {scannedTickets.map((trip) => {
                const isExpanded = Boolean(expandedTrips[trip.id]);
                const isLoadingPhoto = loadingPhotoId === trip.id;
                const isAttaching = attachingTripId === trip.id;
                const thumbUrl = photoCache[trip.id];
                const storeTitle =
                  trip.storeName?.trim() ||
                  extractStoreFromNotes(trip.notes) ||
                  'Ticket de supermercado';
                const websiteHref = trip.website ? formatWebsiteHref(trip.website) : null;
                const qrHref = trip.qrCodeText ? formatWebsiteHref(trip.qrCodeText) : null;

                const detailEntries: Array<{
                  label: string;
                  value: string;
                  href?: string | null;
                  mono?: boolean;
                }> = [
                  { label: 'Supermercado', value: trip.storeName || '' },
                  { label: 'Dirección', value: trip.storeAddress || '' },
                  { label: 'Fecha', value: formatSpanishDate(trip.purchaseDate) },
                  { label: 'Hora', value: trip.purchaseTime || '' },
                  { label: 'Caja', value: trip.registerNumber || '' },
                  { label: 'Vendedor', value: trip.cashierName || '' },
                  { label: 'Terminal', value: trip.terminalId || '' },
                  { label: 'Forma de pago', value: trip.paymentMethod || '' },
                  { label: 'Nº ticket / factura', value: trip.invoiceNumber || '' },
                  { label: 'Página web', value: trip.website || '', href: websiteHref },
                  { label: 'Código QR', value: trip.qrCodeText || '', href: qrHref, mono: !qrHref },
                ].filter((d) => Boolean(d.value.trim()));

                const hasTaxes = Array.isArray(trip.taxBreakdown) && trip.taxBreakdown.length > 0;

                return (
                  <SurfaceCard as="article" key={trip.id} padding="sm" className="space-y-3">
                    {/* Essential Compact Header + Dated Receipt Photo Thumbnail */}
                    <div className="flex items-start gap-3.5">
                      {trip.hasReceiptPhoto ? (
                        <button
                          type="button"
                          onClick={() => handleOpenReceiptPhoto(trip)}
                          aria-label={`Ampliar foto del ticket de ${storeTitle}`}
                          className="group relative h-24 w-20 sm:h-28 sm:w-22 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle hover:border-brand transition-colors cursor-pointer"
                        >
                          {thumbUrl ? (
                            <>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={thumbUrl}
                                alt={`Ticket de ${storeTitle} del ${formatSpanishDate(trip.purchaseDate)}`}
                                className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                              />
                              <span className="absolute inset-x-0 bottom-0 bg-ink/75 px-1.5 py-1 text-[10px] font-semibold text-white flex items-center justify-center gap-1">
                                <ZoomIn className="h-3 w-3" />
                                <span>Ampliar</span>
                              </span>
                            </>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-ink-muted p-1">
                              <Loader2 className="h-4 w-4 animate-spin text-brand" />
                              <span className="text-[10px] font-medium">Cargando</span>
                            </div>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isAttaching}
                          onClick={() => triggerAttachPhotoForTrip(trip)}
                          aria-label={`Adjuntar foto al ticket del ${formatSpanishDate(trip.purchaseDate)}`}
                          className="flex h-24 w-20 sm:h-28 sm:w-22 shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface-subtle px-2 text-center text-ink-secondary hover:border-brand hover:bg-brand-soft hover:text-brand-ink transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {isAttaching ? (
                            <>
                              <Loader2 className="h-5 w-5 animate-spin text-brand" />
                              <span className="text-[11px] font-semibold leading-tight">
                                Leyendo...
                              </span>
                            </>
                          ) : (
                            <>
                              <Camera className="h-5 w-5 text-brand" />
                              <span className="text-[11px] font-semibold leading-tight">
                                Adjuntar foto
                              </span>
                            </>
                          )}
                        </button>
                      )}

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-display text-lg font-bold text-ink truncate">
                              {storeTitle}
                            </h3>
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-muted tabular-nums">
                              <span className="inline-flex items-center gap-1 font-medium text-ink-secondary">
                                <Calendar className="h-3.5 w-3.5 shrink-0 text-brand" />
                                {formatSpanishDate(trip.purchaseDate)}
                              </span>
                              {trip.purchaseTime && <span>· {trip.purchaseTime}</span>}
                              {trip.itemCount > 0 && (
                                <span>
                                  · {trip.itemCount}{' '}
                                  {trip.itemCount === 1 ? 'producto' : 'productos'}
                                </span>
                              )}
                            </p>
                          </div>

                          {typeof trip.totalAmount === 'number' && (
                            <span className="font-display text-lg font-bold text-ink tabular-nums shrink-0">
                              {formatEur(trip.totalAmount)}
                            </span>
                          )}
                        </div>

                        {/* Action Row */}
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-line-subtle">
                          <div className="flex flex-wrap items-center gap-2">
                            {trip.hasReceiptPhoto ? (
                              <Button
                                variant="tonal"
                                size="sm"
                                disabled={isLoadingPhoto}
                                onClick={() => handleOpenReceiptPhoto(trip)}
                              >
                                {isLoadingPhoto ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <ZoomIn className="h-4 w-4" />
                                )}
                                <span>
                                  {isLoadingPhoto ? 'Abriendo...' : 'Ver y ampliar foto'}
                                </span>
                              </Button>
                            ) : (
                              <Button
                                variant="tonal"
                                size="sm"
                                disabled={isAttaching}
                                onClick={() => triggerAttachPhotoForTrip(trip)}
                              >
                                {isAttaching ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Camera className="h-4 w-4" />
                                )}
                                <span>
                                  {isAttaching
                                    ? 'Leyendo ticket...'
                                    : 'Adjuntar foto y leer datos'}
                                </span>
                              </Button>
                            )}

                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleTripDetails(trip.id)}
                              aria-expanded={isExpanded}
                              className="text-brand hover:bg-brand-soft hover:text-brand-ink"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="h-4 w-4" />
                                  <span>Mostrar menos</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="h-4 w-4" />
                                  <span>Mostrar más</span>
                                </>
                              )}
                            </Button>
                          </div>

                          {confirmDeleteTripId === trip.id ? (
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busy}
                                onClick={() => handleDeleteTrip(trip)}
                              >
                                Eliminar
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmDeleteTripId(null)}
                              >
                                Cancelar
                              </Button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTripId(trip.id)}
                              aria-label={`Eliminar ticket del ${formatSpanishDate(trip.purchaseDate)}`}
                              className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted hover:bg-danger-soft hover:text-danger transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Expanded Details (Only visible after pressing "Mostrar más") */}
                    {isExpanded && (
                      <div className="space-y-4 border-t border-line-subtle pt-3.5 text-sm">
                        {detailEntries.length > 0 && (
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
                            {detailEntries.map((entry) => (
                              <div key={entry.label} className="min-w-0">
                                <dt className="text-xs font-semibold text-ink-muted">
                                  {entry.label}
                                </dt>
                                <dd
                                  className={`mt-0.5 text-sm text-ink break-words ${
                                    entry.mono ? 'font-mono text-xs' : ''
                                  }`}
                                >
                                  {entry.href ? (
                                    <a
                                      href={entry.href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                                    >
                                      <span className="break-all">{entry.value}</span>
                                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                    </a>
                                  ) : (
                                    entry.value
                                  )}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}

                        {hasTaxes && (
                          <div className="rounded-xl bg-surface-subtle border border-line-subtle p-3.5">
                            <p className="text-xs font-semibold text-ink-secondary mb-2">
                              Desglose de IVA
                            </p>
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs sm:text-sm text-left tabular-nums">
                                <thead>
                                  <tr className="border-b border-line text-ink-muted">
                                    <th className="py-1.5 pr-4 font-semibold">% IVA</th>
                                    <th className="py-1.5 pr-4 font-semibold">Base</th>
                                    <th className="py-1.5 font-semibold">IVA</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-line-subtle text-ink">
                                  {trip.taxBreakdown!.map((tax, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 pr-4 font-medium">
                                        {tax.ratePercent !== null ? `${tax.ratePercent}%` : '—'}
                                      </td>
                                      <td className="py-1.5 pr-4">{formatEur(tax.baseAmount)}</td>
                                      <td className="py-1.5">{formatEur(tax.vatAmount)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {trip.itemsSummary.length > 0 && (
                          <div>
                            <p className="text-xs font-semibold text-ink-muted mb-1.5">
                              Productos del ticket ({trip.itemsSummary.length})
                            </p>
                            <p className="text-sm text-ink-secondary leading-relaxed">
                              {trip.itemsSummary.join(' · ')}
                            </p>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-line-subtle">
                          <p className="text-xs text-ink-muted">
                            {trip.hasReceiptPhoto
                              ? '¿Quieres sustituir la foto o volver a leer los datos?'
                              : 'Este ticket se guardó antes de archivar fotos. Adjunta la imagen para extraer supermercado, caja, vendedor, QR e IVA.'}
                          </p>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isAttaching}
                            onClick={() => triggerAttachPhotoForTrip(trip)}
                          >
                            {isAttaching ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Camera className="h-3.5 w-3.5 text-brand" />
                            )}
                            <span>
                              {trip.hasReceiptPhoto
                                ? 'Actualizar foto y datos'
                                : 'Adjuntar foto del ticket'}
                            </span>
                          </Button>
                        </div>
                      </div>
                    )}
                  </SurfaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: VALIDATED SHOPPING LIST PURCHASES */}
      {subTab === 'validadas' && (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-ink">
              Compras validadas de la lista
            </h2>
            <p className="text-sm text-ink-muted">
              Compras completadas desde tu lista al pulsar «Finalizar compra y archivar».
            </p>
          </div>

          {validatedPurchases.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="Todavía no hay compras validadas archivadas"
              description="Cuando marques productos como comprados en tu lista y pulses «Finalizar compra y archivar», aparecerán aquí."
            />
          ) : (
            <div className="space-y-3">
              {validatedPurchases.map((trip) => {
                const isExpanded = Boolean(expandedTrips[trip.id]);
                return (
                  <SurfaceCard as="article" key={trip.id} padding="sm" className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-lg font-bold text-ink">Compra validada</h3>
                        <p className="mt-0.5 text-sm text-ink-muted tabular-nums">
                          {formatSpanishDate(trip.purchaseDate)}
                          {trip.itemCount > 0
                            ? ` · ${trip.itemCount} ${trip.itemCount === 1 ? 'producto' : 'productos'}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleTripDetails(trip.id)}
                        aria-expanded={isExpanded}
                        className="text-brand hover:bg-brand-soft hover:text-brand-ink"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-4 w-4" />
                            <span>Mostrar menos</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-4 w-4" />
                            <span>Mostrar más</span>
                          </>
                        )}
                      </Button>

                      {confirmDeleteTripId === trip.id ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleDeleteTrip(trip)}
                          >
                            Eliminar
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteTripId(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTripId(trip.id)}
                          aria-label={`Eliminar compra del ${formatSpanishDate(trip.purchaseDate)}`}
                          className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted hover:bg-danger-soft hover:text-danger transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {isExpanded && trip.itemsSummary.length > 0 && (
                      <div className="border-t border-line-subtle pt-3.5 text-sm">
                        <p className="text-xs font-semibold text-ink-muted mb-1.5">
                          Productos comprados ({trip.itemsSummary.length})
                        </p>
                        <p className="text-sm text-ink-secondary leading-relaxed">
                          {trip.itemsSummary.join(' · ')}
                        </p>
                      </div>
                    )}
                  </SurfaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal: Confirm Bought Quantity -> Add to Inventory */}
      <ModalShell
        open={Boolean(confirmItem)}
        onClose={() => setConfirmItem(null)}
        title="¿Cuánto has comprado?"
        subtitle={confirmItem?.name}
        maxWidth="max-w-md"
        leading={
          confirmItem ? (
            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
              <Image
                src={getFoodIconImage(confirmItem.name, confirmItem.category).src}
                alt={confirmItem.name}
                width={48}
                height={48}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          ) : undefined
        }
      >
        {confirmItem && (
          <div className="space-y-6">
            <div className="py-2 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() =>
                  setConfirmQty((q) => Math.max(0.5, Math.round((q - 1) * 100) / 100))
                }
                aria-label="Restar cantidad"
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line-strong bg-surface-subtle text-navy hover:bg-brand-soft hover:text-brand-ink hover:border-brand-line active:scale-[0.95] transition-[background-color,border-color,color,transform] duration-150 cursor-pointer"
              >
                <Minus className="h-5 w-5" />
              </button>
              <div className="text-center">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0.1}
                  max={100000}
                  step="any"
                  aria-label="Cantidad comprada"
                  value={confirmQty}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    setConfirmQty(Number.isFinite(parsed) ? Math.max(0.1, parsed) : 0.1);
                  }}
                  className="w-24 text-center font-display text-3xl font-extrabold tabular-nums text-navy border-b-2 border-brand bg-transparent py-1 rounded-lg focus:outline-none focus:ring-3 focus:ring-brand/15 focus:border-brand-hover"
                />
                <p className="text-sm text-ink-muted mt-1">{confirmItem.unit}</p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmQty((q) => Math.round((q + 1) * 100) / 100)}
                aria-label="Sumar cantidad"
                className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white hover:bg-brand-hover active:scale-[0.95] transition-[background-color,transform] duration-150 cursor-pointer"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>

            <div className="flex gap-3">
              <Button
                variant="secondary"
                size="lg"
                onClick={() => setConfirmItem(null)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                size="lg"
                disabled={busy}
                onClick={handleConfirmPurchase}
                className="flex-1"
              >
                Confirmar y sumar
              </Button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Zoomable Receipt Photo Lightbox */}
      <ReceiptPhotoLightbox
        open={lightboxState.open}
        imageUrl={lightboxState.imageUrl}
        storeName={lightboxState.storeName}
        purchaseDate={lightboxState.purchaseDate}
        purchaseTime={lightboxState.purchaseTime}
        onClose={() => setLightboxState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
