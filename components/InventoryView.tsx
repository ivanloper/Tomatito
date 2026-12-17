'use client';

import React, { useMemo, useState, useEffect } from 'react';
import Image from 'next/image';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  Sparkles,
  ShoppingCart,
  AlertTriangle,
  Clock,
  Camera,
  RotateCcw,
  PackageOpen,
  ChefHat,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  COMMON_PRODUCTS,
  CommonProductTemplate,
  CookingMealIntent,
  ExpiryType,
  FOOD_CATEGORIES,
  HOME_CATEGORIES,
  Household,
  InventoryItem,
  LOCATIONS,
  ProductGroup,
  ShoppingItem,
  StorageLocation,
  UNITS,
  UnitType,
  formatSpanishDate,
  getExpiryStatus,
  getLocationLabel,
  getStockStatus,
  getTodayISO,
  mapProductCategoryToShoppingCategory,
} from '@/lib/types';
import {
  InventoryInput,
  addInventoryItem,
  addMultipleInventoryItems,
  backfillMissingExpiries,
  deleteInventoryItem,
  updateInventoryItem,
  updateInventoryQuantity,
  upsertShoppingItems,
} from '@/lib/household-service';
import { estimateShelfLife, resolveItemExpiry } from '@/lib/shelf-life';
import { getFoodIconImage } from '@/lib/food-icon';
import { ExpiryControlPanel } from './ExpiryControlPanel';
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
  SurfaceCard,
} from './ui/primitives';

interface InventoryViewProps {
  household: Household;
  uid: string;
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  initialAction?: string | null;
  onActionHandled?: () => void;
  onOpenPhotoCapture?: () => void;
  onOpenWhatToCook?: (defaultIntent?: CookingMealIntent) => void;
  onOpenAssistant?: (initialPrompt?: string) => void;
  onNotify: (msg: string) => void;
}

function getQuantityStep(unit: UnitType): number {
  if (unit === 'gramos' || unit === 'mililitros') return 100;
  if (unit === 'kilogramos' || unit === 'litros') return 0.5;
  return 1;
}

function createFreshForm(): InventoryInput {
  const today = getTodayISO();
  const est = estimateShelfLife('', 'Verduras', 'nevera', today);
  return {
    name: '',
    category: 'Verduras',
    group: 'alimentacion',
    quantity: 1,
    unit: 'unidades',
    location: 'nevera',
    minQuantity: 1,
    purchaseDate: today,
    expiryDate: est.expiryDate,
    expiryType: est.expiryType,
    expiryEstimated: est.days !== null,
    notes: '',
  };
}

export function InventoryView({
  household,
  uid,
  inventory,
  shoppingList,
  initialAction,
  onActionHandled,
  onOpenPhotoCapture,
  onOpenWhatToCook,
  onOpenAssistant,
  onNotify,
}: InventoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<'todos' | ProductGroup>('todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [locationFilter, setLocationFilter] = useState<string>('todas');
  const [spaceShortcut, setSpaceShortcut] = useState<
    'todo' | 'nevera' | 'despensa' | 'congelador' | 'limpieza' | 'higiene'
  >('todo');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'disponible' | 'poco' | 'agotado' | 'caducidad'>(() => {
    if (initialAction?.startsWith('filter:')) {
      const candidate = initialAction.replace('filter:', '');
      if (
        candidate === 'disponible' ||
        candidate === 'poco' ||
        candidate === 'agotado' ||
        candidate === 'caducidad'
      ) {
        return candidate;
      }
    }
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('filtro') === 'caducidad') {
        return 'caducidad';
      }
    }
    return 'todos';
  });

  const [showFormModal, setShowFormModal] = useState(() => initialAction === 'add');
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState<InventoryInput>(() => createFreshForm());
  const [autoCalcExpiry, setAutoCalcExpiry] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [showQuickAdd, setShowQuickAdd] = useState(() => initialAction === 'quick');
  const [selectedQuick, setSelectedQuick] = useState<Record<string, number>>({});
  const [quickGroup, setQuickGroup] = useState<'todos' | ProductGroup>('todos');

  useEffect(() => {
    if (initialAction) {
      onActionHandled?.();
    }
  }, [initialAction, onActionHandled]);

  const availableCategories = useMemo(() => {
    if (groupFilter === 'alimentacion') return [...FOOD_CATEGORIES];
    if (groupFilter === 'hogar') return [...HOME_CATEGORIES];
    return [...ALL_CATEGORIES];
  }, [groupFilter]);

  const filteredItems = useMemo(() => {
    return inventory
      .filter((item) => {
        if (spaceShortcut === 'nevera' && item.location !== 'nevera') return false;
        if (spaceShortcut === 'despensa' && item.location !== 'despensa') return false;
        if (spaceShortcut === 'congelador' && item.location !== 'congelador') return false;
        if (
          spaceShortcut === 'limpieza' &&
          item.category !== 'Limpieza' &&
          item.category !== 'Lavandería' &&
          item.category !== 'Papel y productos desechables'
        ) {
          return false;
        }
        if (spaceShortcut === 'higiene' && item.category !== 'Higiene personal') return false;
        if (groupFilter !== 'todos' && item.group !== groupFilter) return false;
        if (categoryFilter !== 'todas' && item.category !== categoryFilter) return false;
        if (locationFilter !== 'todas' && item.location !== locationFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          if (
            !item.name.toLowerCase().includes(q) &&
            !item.category.toLowerCase().includes(q) &&
            !item.notes.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        if (statusFilter === 'caducidad') {
          const resolved = resolveItemExpiry(item);
          const exp = getExpiryStatus({
            quantity: item.quantity,
            expiryDate: resolved.expiryDate,
            expiryType: resolved.expiryType,
          }).status;
          return (
            exp === 'caducado' ||
            exp === 'caducidad_proxima' ||
            exp === 'consumo_preferente_pasado' ||
            exp === 'consumo_preferente_proximo'
          );
        }
        if (statusFilter !== 'todos') {
          return getStockStatus(item) === statusFilter;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [inventory, spaceShortcut, groupFilter, categoryFilter, locationFilter, searchQuery, statusFilter]);

  const groupedByCategory = useMemo(() => {
    const map: Record<string, InventoryItem[]> = {};
    for (const item of filteredItems) {
      if (!map[item.category]) map[item.category] = [];
      map[item.category].push(item);
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b, 'es'));
  }, [filteredItems]);

  const liveEstimate = useMemo(
    () =>
      estimateShelfLife(
        form.name,
        form.category,
        form.location,
        form.purchaseDate || getTodayISO()
      ),
    [form.name, form.category, form.location, form.purchaseDate]
  );

  const applyFormChangeWithAutoExpiry = (
    patch: Partial<InventoryInput>,
    keepAuto = autoCalcExpiry
  ) => {
    setForm((prev) => {
      const next: InventoryInput = { ...prev, ...patch };
      if (keepAuto) {
        const est = estimateShelfLife(
          next.name,
          next.category,
          next.location,
          next.purchaseDate || getTodayISO()
        );
        next.expiryDate = est.expiryDate;
        next.expiryType = est.expiryType;
        next.expiryEstimated = est.days !== null;
      }
      return next;
    });
  };

  const openAddModal = () => {
    setEditingItem(null);
    setAutoCalcExpiry(true);
    setForm(createFreshForm());
    setShowFormModal(true);
  };

  const openEditModal = (item: InventoryItem) => {
    const resolved = resolveItemExpiry(item);
    setEditingItem(item);
    setAutoCalcExpiry(Boolean(resolved.expiryEstimated));
    setForm({
      name: item.name,
      category: item.category,
      group: item.group,
      quantity: item.quantity,
      unit: item.unit,
      location: item.location,
      minQuantity: item.minQuantity,
      purchaseDate: resolved.purchaseDate || '',
      expiryDate: resolved.expiryDate,
      expiryType: resolved.expiryType,
      expiryEstimated: resolved.expiryEstimated,
      notes: item.notes,
    });
    setShowFormModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      if (editingItem) {
        await updateInventoryItem(household.id, editingItem.id, form);
        onNotify(`Se ha actualizado «${form.name.trim()}».`);
      } else {
        await addInventoryItem(household, uid, form);
        onNotify(`Se ha añadido «${form.name.trim()}» a tu casa.`);
      }
      setShowFormModal(false);
    } catch {
      onNotify('No se pudo guardar el producto ahora mismo. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const handleStepQty = async (item: InventoryItem, deltaSign: 1 | -1) => {
    const step = getQuantityStep(item.unit);
    const nextQty = Math.max(0, Math.round((item.quantity + deltaSign * step) * 100) / 100);
    try {
      await updateInventoryQuantity(household.id, item.id, nextQty);
    } catch {
      onNotify('No se pudo actualizar la cantidad ahora mismo. Inténtalo de nuevo.');
    }
  };

  const handleMarkConsumed = async (item: InventoryItem) => {
    try {
      await updateInventoryQuantity(household.id, item.id, 0);
      onNotify(`«${item.name}» marcado como consumido.`);
    } catch {
      onNotify('No se pudo marcar como consumido ahora mismo. Inténtalo de nuevo.');
    }
  };

  const handleBackfillLegacyExpiries = async () => {
    try {
      const updated = await backfillMissingExpiries(household.id, inventory);
      if (updated > 0) {
        onNotify(
          `Se han guardado fechas de compra y caducidad estimada en ${updated} ${
            updated === 1 ? 'producto' : 'productos'
          }.`
        );
      } else {
        onNotify('Todos tus productos ya tenían su fecha guardada.');
      }
    } catch {
      onNotify('No se pudieron guardar las fechas ahora mismo. Inténtalo de nuevo.');
    }
  };

  const handleDelete = async (item: InventoryItem) => {
    try {
      await deleteInventoryItem(household.id, item.id);
      setConfirmDeleteId(null);
      onNotify(`Se ha eliminado «${item.name}» de tu inventario.`);
    } catch {
      onNotify('No se pudo eliminar el producto ahora mismo. Inténtalo de nuevo.');
    }
  };

  const handleAddToShopping = async (item: InventoryItem) => {
    const qty = Math.max(1, item.minQuantity > 0 ? item.minQuantity : 1);
    try {
      await upsertShoppingItems(household, uid, shoppingList, [
        {
          name: item.name,
          category: mapProductCategoryToShoppingCategory(item.category),
          quantity: qty,
          unit: item.unit,
          source: 'inventario',
          inventoryItemId: item.id,
          notes: item.quantity <= 0 ? 'Producto agotado' : 'Queda poco',
        },
      ]);
      onNotify(`«${item.name}» añadido a tu lista de la compra.`);
    } catch {
      onNotify('No se pudo añadir el producto a tu lista de la compra. Inténtalo de nuevo.');
    }
  };

  const toggleQuickProduct = (tpl: CommonProductTemplate) => {
    setSelectedQuick((prev) => {
      const next = { ...prev };
      if (next[tpl.name] !== undefined) {
        delete next[tpl.name];
      } else {
        next[tpl.name] = tpl.defaultQty;
      }
      return next;
    });
  };

  const handleSaveQuickProducts = async () => {
    const chosen = COMMON_PRODUCTS.filter((p) => selectedQuick[p.name] !== undefined);
    if (chosen.length === 0) return;
    setSaving(true);
    try {
      const today = getTodayISO();
      const inputs: InventoryInput[] = chosen.map((p) => {
        const est = estimateShelfLife(p.name, p.category, p.location, today);
        return {
          name: p.name,
          category: p.category,
          group: p.group,
          quantity: selectedQuick[p.name],
          unit: p.unit,
          location: p.location,
          minQuantity: p.minQty,
          purchaseDate: today,
          expiryDate: est.expiryDate,
          expiryType: est.expiryType,
          expiryEstimated: est.days !== null,
          notes: '',
        };
      });
      await addMultipleInventoryItems(household, uid, inputs);
      setSelectedQuick({});
      setShowQuickAdd(false);
      onNotify(`Se han añadido ${inputs.length} productos con su fecha de compra y caducidad estimada.`);
    } catch {
      onNotify('No se pudieron guardar los productos seleccionados. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const formCategories = form.group === 'alimentacion' ? FOOD_CATEGORIES : HOME_CATEGORIES;

  return (
    <div className="space-y-6">
      {/* Header & Main Actions */}
      <PageHeader
        title="Mi casa"
        actions={
          <>
            {onOpenWhatToCook && (
              <Button variant="tonal" onClick={() => onOpenWhatToCook()}>
                <ChefHat className="h-4 w-4 shrink-0" />
                <span>¿Qué puedo cocinar?</span>
              </Button>
            )}
            {onOpenPhotoCapture && (
              <Button variant="secondary" onClick={onOpenPhotoCapture}>
                <Camera className="h-4 w-4 text-brand shrink-0" />
                <span>Añadir con foto</span>
              </Button>
            )}
            <Button variant="secondary" onClick={() => setShowQuickAdd(true)}>
              <Sparkles className="h-4 w-4 text-brand shrink-0" />
              <span>Habituales</span>
            </Button>
            <Button variant="primary" onClick={openAddModal}>
              <Plus className="h-4 w-4 shrink-0" />
              <span>Añadir producto</span>
            </Button>
          </>
        }
      />

      {/* Expiry & Shelf-Life Control Panel */}
      {inventory.length > 0 && (
        <ExpiryControlPanel
          inventory={inventory}
          onEditItem={openEditModal}
          onMarkConsumed={handleMarkConsumed}
          onFilterExpiringInList={() => {
            setStatusFilter('caducidad');
            setSearchQuery('');
            setGroupFilter('todos');
            setCategoryFilter('todas');
            setLocationFilter('todas');
          }}
          onCookWithExpiring={
            onOpenAssistant
              ? (names) =>
                  onOpenAssistant(
                    `¿Qué podemos cocinar aprovechando estos productos próximos a caducar: ${names.join(', ')}?`
                  )
              : undefined
          }
          onBackfillLegacyExpiries={handleBackfillLegacyExpiries}
        />
      )}

      {/* Direct Domestic Space Switcher (Nevera, Despensa, Congelador, Limpieza, Higiene) */}
      <nav
        aria-label="Espacios de tu casa"
        className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
      >
        {(
          [
            { id: 'todo', label: 'Todo', count: inventory.length },
            {
              id: 'nevera',
              label: 'Nevera',
              count: inventory.filter((i) => i.location === 'nevera').length,
            },
            {
              id: 'despensa',
              label: 'Despensa',
              count: inventory.filter((i) => i.location === 'despensa').length,
            },
            {
              id: 'congelador',
              label: 'Congelador',
              count: inventory.filter((i) => i.location === 'congelador').length,
            },
            {
              id: 'limpieza',
              label: 'Limpieza',
              count: inventory.filter(
                (i) =>
                  i.category === 'Limpieza' ||
                  i.category === 'Lavandería' ||
                  i.category === 'Papel y productos desechables'
              ).length,
            },
            {
              id: 'higiene',
              label: 'Higiene',
              count: inventory.filter((i) => i.category === 'Higiene personal').length,
            },
          ] as const
        ).map((space) => {
          const active = spaceShortcut === space.id;
          return (
            <button
              key={space.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setSpaceShortcut(space.id);
                setLocationFilter('todas');
                setCategoryFilter('todas');
                setGroupFilter('todos');
              }}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-sm font-semibold whitespace-nowrap shrink-0 transition-[background-color,color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer ${
                active
                  ? 'bg-navy text-white border border-navy shadow-[0_1px_2px_rgba(11,47,80,0.12)]'
                  : 'bg-surface text-navy border border-line hover:bg-surface-subtle hover:border-line-strong'
              }`}
            >
              <span>{space.label}</span>
              <span
                className={`text-xs font-bold tabular-nums ${
                  active ? 'text-brand-soft' : 'text-ink-secondary'
                }`}
              >
                {space.count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Search & Filters */}
      <SurfaceCard padding="sm" className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-muted" />
            <FieldInput
              type="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar producto (ej. leche, pollo, detergente...)"
              className="pl-10"
            />
          </div>

          <div className="md:col-span-4">
            <FieldSelect
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="todas">Todas las categorías</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </FieldSelect>
          </div>

          <div className="md:col-span-3">
            <FieldSelect
              aria-label="Filtrar por ubicación"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
            >
              <option value="todas">Todas las ubicaciones</option>
              {LOCATIONS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </FieldSelect>
          </div>
        </div>

        {/* Interactive Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <SegmentedControl
            ariaLabel="Filtrar por tipo de producto"
            fullWidthMobile
            value={groupFilter}
            onChange={(val) => {
              setGroupFilter(val);
              setCategoryFilter('todas');
            }}
            options={[
              { id: 'todos', label: 'Todo' },
              { id: 'alimentacion', label: 'Alimentación' },
              { id: 'hogar', label: 'Hogar' },
            ]}
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'todos', label: 'Todos los estados' },
                { id: 'disponible', label: 'Disponible' },
                { id: 'poco', label: 'Queda poco' },
                { id: 'agotado', label: 'Agotado' },
                { id: 'caducidad', label: 'Caducidad próxima' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-[40px] rounded-xl px-3.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-brand text-white'
                    : 'bg-surface-subtle text-ink-secondary hover:bg-brand-soft hover:text-brand-ink'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>
      </SurfaceCard>

      {/* Inventory List */}
      {inventory.length === 0 ? (
        <EmptyState
          icon={<PackageOpen className="h-6 w-6" />}
          title="Aún no hay productos anotados"
          description="No damos por hecho lo que tienes en la despensa. Empieza eligiendo productos habituales de una lista o añade tu primer producto manualmente."
          actions={
            <>
              <Button variant="primary" size="lg" onClick={() => setShowQuickAdd(true)}>
                <Sparkles className="h-4 w-4" />
                <span>Elegir productos habituales</span>
              </Button>
              <Button variant="secondary" size="lg" onClick={openAddModal}>
                <Plus className="h-4 w-4" />
                <span>Añadir uno a uno</span>
              </Button>
            </>
          }
        />
      ) : groupedByCategory.length === 0 ? (
        <EmptyState
          title="No hay productos que coincidan con ese filtro"
          actions={
            <Button
              variant="tonal"
              onClick={() => {
                setSearchQuery('');
                setSpaceShortcut('todo');
                setGroupFilter('todos');
                setCategoryFilter('todas');
                setLocationFilter('todas');
                setStatusFilter('todos');
              }}
            >
              Ver todos mis productos
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {groupedByCategory.map(([category, items]) => (
            <section key={category} className="space-y-2.5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy">{category}</h2>
                <span className="text-xs sm:text-sm font-medium text-ink-secondary tabular-nums">
                  {items.length} {items.length === 1 ? 'producto' : 'productos'}
                </span>
              </div>

              <SurfaceCard padding="none" className="divide-y divide-line-subtle overflow-hidden">
                {items.map((item) => {
                  const stock = getStockStatus(item);
                  const resolvedExpiry = resolveItemExpiry(item);
                  const expiry = getExpiryStatus({
                    quantity: item.quantity,
                    expiryDate: resolvedExpiry.expiryDate,
                    expiryType: resolvedExpiry.expiryType,
                  });
                  const stockLabel =
                    stock === 'agotado'
                      ? 'Agotado'
                      : stock === 'poco'
                        ? 'Queda poco'
                        : 'Disponible';
                  const stockColor =
                    stock === 'agotado'
                      ? 'text-danger'
                      : stock === 'poco'
                        ? 'text-warning'
                        : 'text-success';

                  const foodIcon = getFoodIconImage(item.name, item.category);

                  return (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-surface-subtle/70 transition-colors"
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <div className="h-12 w-12 sm:h-14 sm:w-14 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
                          <Image
                            src={foodIcon.src}
                            alt={foodIcon.label}
                            width={56}
                            height={56}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                            <h3 className="font-display text-base sm:text-[17px] font-extrabold text-ink break-words">
                              {item.name}
                            </h3>
                            <span className={`text-xs sm:text-sm font-semibold whitespace-nowrap ${stockColor}`}>
                              {stockLabel}
                            </span>
                          </div>

                          <p className="text-xs sm:text-sm text-ink-muted leading-relaxed">
                            {getLocationLabel(item.location)} · Mínimo deseado:{' '}
                            <span className="tabular-nums">
                              {item.minQuantity} {item.unit}
                            </span>
                            {resolvedExpiry.purchaseDate && (
                              <> · Comprado: {formatSpanishDate(resolvedExpiry.purchaseDate)}</>
                            )}
                            {resolvedExpiry.expiryDate && resolvedExpiry.expiryType !== 'ninguna' && (
                              <>
                                {' '}
                                ·{' '}
                                {resolvedExpiry.expiryType === 'caducidad'
                                  ? resolvedExpiry.expiryEstimated
                                    ? 'Caducidad est.'
                                    : 'Caducidad'
                                  : resolvedExpiry.expiryEstimated
                                    ? 'Consumo pref. est.'
                                    : 'Consumo preferente'}
                                : {formatSpanishDate(resolvedExpiry.expiryDate)}
                              </>
                            )}
                          </p>

                          {expiry.label && (
                            <p
                              className={`flex items-center gap-1.5 text-xs sm:text-sm font-semibold pt-0.5 ${
                                expiry.status === 'caducado' ? 'text-danger' : 'text-warning'
                              }`}
                            >
                              {expiry.status === 'caducado' ? (
                                <AlertTriangle className="h-4 w-4 shrink-0" />
                              ) : (
                                <Clock className="h-4 w-4 shrink-0" />
                              )}
                              <span>{expiry.label}</span>
                            </p>
                          )}

                          {item.notes && (
                            <p className="text-xs sm:text-sm text-ink-secondary italic">{item.notes}</p>
                          )}
                        </div>
                      </div>

                      {/* Unified Accessible + / - Quantity Controls & Actions */}
                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
                        <QuantityStepper
                          value={item.quantity}
                          unitLabel={item.unit}
                          onDecrement={() => handleStepQty(item, -1)}
                          onIncrement={() => handleStepQty(item, 1)}
                          decrementLabel={`Restar cantidad a ${item.name}`}
                          incrementLabel={`Sumar cantidad a ${item.name}`}
                          accentIncrement
                        />

                        <div className="flex items-center gap-1">
                          {(stock === 'poco' || stock === 'agotado') && (
                            <Button
                              variant="tonal"
                              size="sm"
                              onClick={() => handleAddToShopping(item)}
                              title="Añadir a la lista de la compra"
                              className="min-h-[44px]"
                            >
                              <ShoppingCart className="h-4 w-4 shrink-0" />
                              <span className="hidden md:inline">Comprar</span>
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEditModal(item)}
                            aria-label={`Editar ${item.name}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          {confirmDeleteId === item.id ? (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => handleDelete(item)}
                              className="min-h-[44px]"
                            >
                              ¿Borrar?
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label={`Eliminar ${item.name}`}
                              className="text-ink-muted hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </SurfaceCard>
            </section>
          ))}
        </div>
      )}

      {/* Modal: Add / Edit Product */}
      <ModalShell
        open={showFormModal}
        onClose={() => setShowFormModal(false)}
        title={editingItem ? 'Editar producto' : 'Añadir producto a casa'}
        leading={
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
            <Image
              src={getFoodIconImage(form.name, form.category).src}
              alt={getFoodIconImage(form.name, form.category).label}
              width={44}
              height={44}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        }
      >
        <form onSubmit={handleSaveForm} className="space-y-5">
          <div>
            <FieldLabel>Nombre del producto *</FieldLabel>
            <FieldInput
              type="text"
              required
              maxLength={100}
              value={form.name}
              onChange={(e) => applyFormChangeWithAutoExpiry({ name: e.target.value })}
              placeholder="Ej: Leche entera, Manzanas, Pechuga de pollo..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel>Tipo de producto</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'alimentacion', label: 'Alimentación' },
                    { id: 'hogar', label: 'Hogar' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() =>
                      applyFormChangeWithAutoExpiry({
                        group: g.id,
                        category: g.id === 'alimentacion' ? FOOD_CATEGORIES[0] : HOME_CATEGORIES[0],
                        location: g.id === 'alimentacion' ? 'nevera' : 'armario',
                      })
                    }
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                      form.group === g.id
                        ? 'border-brand bg-brand-soft text-brand-ink'
                        : 'border-line-strong bg-surface text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <FieldLabel>Categoría</FieldLabel>
              <FieldSelect
                value={form.category}
                onChange={(e) => applyFormChangeWithAutoExpiry({ category: e.target.value })}
              >
                {formCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </FieldSelect>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <FieldLabel>Cantidad actual</FieldLabel>
              <FieldInput
                type="number"
                min={0}
                max={100000}
                step="any"
                required
                value={form.quantity}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  setForm({ ...form, quantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0 });
                }}
                className="tabular-nums"
              />
            </div>
            <div>
              <FieldLabel>Unidad</FieldLabel>
              <FieldSelect
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value as UnitType })}
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </FieldSelect>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <FieldLabel>Mínimo deseado</FieldLabel>
              <FieldInput
                type="number"
                min={0}
                max={100000}
                step="any"
                required
                value={form.minQuantity}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  setForm({
                    ...form,
                    minQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                  });
                }}
                className="tabular-nums"
              />
            </div>
          </div>

          <div>
            <FieldLabel>¿Dónde lo guardas?</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {LOCATIONS.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() =>
                    applyFormChangeWithAutoExpiry({ location: loc.id as StorageLocation })
                  }
                  className={`min-h-[44px] rounded-xl border px-4 text-sm font-semibold transition-colors cursor-pointer ${
                    form.location === loc.id
                      ? 'border-brand bg-brand-soft text-brand-ink'
                      : 'border-line-strong bg-surface text-ink-secondary hover:bg-surface-subtle'
                  }`}
                >
                  {loc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Fecha de compra + Caducidad automática basada en media del alimento */}
          <div className="rounded-2xl border border-line bg-surface-subtle p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <FieldLabel>Fecha de compra</FieldLabel>
                <FieldInput
                  type="date"
                  value={form.purchaseDate || ''}
                  onChange={(e) =>
                    applyFormChangeWithAutoExpiry({ purchaseDate: e.target.value })
                  }
                  className="bg-surface"
                />
              </div>

              <div>
                <FieldLabel>Tipo de caducidad</FieldLabel>
                <FieldSelect
                  value={form.expiryType}
                  onChange={(e) => {
                    const nextType = e.target.value as ExpiryType;
                    setAutoCalcExpiry(false);
                    setForm((prev) => ({
                      ...prev,
                      expiryType: nextType,
                      expiryDate: nextType === 'ninguna' ? '' : prev.expiryDate,
                      expiryEstimated: false,
                    }));
                  }}
                  className="bg-surface"
                >
                  <option value="ninguna">Sin fecha</option>
                  <option value="caducidad">Fecha de caducidad (frescos)</option>
                  <option value="consumo_preferente">Consumo preferente / vida útil</option>
                </FieldSelect>
              </div>
            </div>

            {form.expiryType !== 'ninguna' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-sm font-semibold text-ink">
                    {form.expiryEstimated ? 'Fecha estimada de caducidad' : 'Fecha de caducidad'}
                  </label>
                  {!autoCalcExpiry && liveEstimate.days !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setAutoCalcExpiry(true);
                        applyFormChangeWithAutoExpiry({}, true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Recalcular según media</span>
                    </button>
                  )}
                </div>
                <FieldInput
                  type="date"
                  value={form.expiryDate}
                  onChange={(e) => {
                    setAutoCalcExpiry(false);
                    setForm((prev) => ({
                      ...prev,
                      expiryDate: e.target.value,
                      expiryEstimated: false,
                    }));
                  }}
                  className="bg-surface"
                />
              </div>
            )}

            <div className="flex items-start justify-between gap-2 text-xs text-ink-secondary">
              <p className="leading-relaxed">
                <span className="font-semibold text-brand-ink">
                  Media orientativa ({liveEstimate.rangeLabel}):
                </span>{' '}
                {liveEstimate.guidance}
              </p>
              {!autoCalcExpiry && form.expiryType === 'ninguna' && liveEstimate.days !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setAutoCalcExpiry(true);
                    applyFormChangeWithAutoExpiry({}, true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand hover:underline cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Usar media</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <FieldLabel>Notas opcionales</FieldLabel>
            <FieldInput
              type="text"
              maxLength={300}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Ej: Marca habitual, abierto ayer..."
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-line-subtle">
            <Button variant="secondary" onClick={() => setShowFormModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Guardando...' : editingItem ? 'Guardar cambios' : 'Guardar producto'}
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Modal: Quick Add Common Products */}
      <ModalShell
        open={showQuickAdd}
        onClose={() => setShowQuickAdd(false)}
        title="Añadir productos habituales"
        subtitle="Toca únicamente los productos que tienes ahora mismo en casa."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <SegmentedControl
            ariaLabel="Filtrar habituales por grupo"
            fullWidthMobile
            value={quickGroup}
            onChange={setQuickGroup}
            options={[
              { id: 'todos', label: 'Todos' },
              { id: 'alimentacion', label: 'Alimentación' },
              { id: 'hogar', label: 'Limpieza y hogar' },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[52vh] overflow-y-auto pr-1">
            {COMMON_PRODUCTS.filter(
              (p) => quickGroup === 'todos' || p.group === quickGroup
            ).map((tpl) => {
              const isSelected = selectedQuick[tpl.name] !== undefined;
              const alreadyExists = inventory.some(
                (i) => i.name.trim().toLowerCase() === tpl.name.toLowerCase()
              );

              const tplIcon = getFoodIconImage(tpl.name, tpl.category);

              return (
                <button
                  key={tpl.name}
                  type="button"
                  onClick={() => toggleQuickProduct(tpl)}
                  className={`min-h-[68px] rounded-2xl border p-3.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-brand bg-brand-soft/80'
                      : 'border-line bg-surface hover:bg-surface-subtle'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-subtle">
                      <Image
                        src={tplIcon.src}
                        alt={tplIcon.label}
                        width={44}
                        height={44}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[15px] font-bold text-ink truncate">{tpl.name}</p>
                      <p className="text-xs text-ink-muted">
                        {tpl.defaultQty} {tpl.unit} · {getLocationLabel(tpl.location)}
                        {alreadyExists ? ' · Ya anotado' : ''}
                      </p>
                    </div>
                  </div>
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      isSelected
                        ? 'border-brand bg-brand text-white'
                        : 'border-line-strong bg-surface'
                    }`}
                  >
                    {isSelected && <Check className="h-4 w-4" />}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-line-subtle flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-ink-secondary tabular-nums">
              {Object.keys(selectedQuick).length} seleccionados
            </span>
            <Button
              variant="primary"
              size="lg"
              disabled={saving || Object.keys(selectedQuick).length === 0}
              onClick={handleSaveQuickProducts}
            >
              {saving ? 'Añadiendo...' : 'Añadir seleccionados'}
            </Button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
