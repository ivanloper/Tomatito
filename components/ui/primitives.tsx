'use client';

import React, { useEffect, useId } from 'react';
import { motion } from 'motion/react';
import {
  Minus,
  Plus,
  X,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ============================================================================
// Button & IconButton Primitives (Emil Kowalski press feedback + WCAG 2.2 AA)
// ============================================================================
export type ButtonVariant =
  | 'primary'
  | 'navy'
  | 'tonal'
  | 'cream'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'dangerSoft';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

const BUTTON_VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-white hover:bg-brand-hover active:bg-brand-active shadow-[0_1px_2px_rgba(23,37,31,0.1)]',
  navy:
    'bg-navy text-white hover:bg-navy-hover shadow-[0_1px_2px_rgba(11,47,80,0.14)]',
  tonal:
    'bg-brand-soft text-brand-ink border border-brand-line hover:bg-brand-soft-hover',
  cream:
    'bg-cream text-ink border border-cream-line hover:bg-cream-hover',
  secondary:
    'bg-surface text-ink border border-line-strong hover:bg-surface-subtle hover:border-ink-muted/50',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-surface-muted hover:text-ink',
  danger:
    'bg-danger text-white hover:bg-danger-hover shadow-[0_1px_2px_rgba(185,28,28,0.12)]',
  dangerSoft:
    'bg-danger-soft text-danger border border-danger-line hover:bg-red-100/80',
};

const BUTTON_SIZE_STYLES: Record<ButtonSize, string> = {
  sm: 'min-h-[42px] px-3.5 py-2 text-sm rounded-xl gap-1.5',
  md: 'min-h-[46px] px-4 py-2.5 text-sm sm:text-[15px] font-semibold rounded-xl gap-2',
  lg: 'min-h-[52px] px-5 py-3 text-base font-semibold rounded-xl gap-2',
  icon: 'h-11 w-11 rounded-xl p-0',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center font-semibold whitespace-nowrap shrink-0 cursor-pointer select-none transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-55 disabled:pointer-events-none',
        BUTTON_VARIANT_STYLES[variant],
        BUTTON_SIZE_STYLES[size],
        fullWidth && 'w-full',
        className
      )}
      {...props}
    />
  );
}

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: 'ghost' | 'secondary' | 'dangerSoft' | 'tonal';
}

export function IconButton({
  label,
  variant = 'ghost',
  className,
  type = 'button',
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl cursor-pointer select-none transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.95] disabled:opacity-50 disabled:pointer-events-none',
        BUTTON_VARIANT_STYLES[variant],
        className
      )}
      {...props}
    />
  );
}

// ============================================================================
// PageHeader Primitive (Unified editorial header across all 6 main sections)
// ============================================================================
export interface PageHeaderProps {
  kicker?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({ kicker, title, description, actions, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-col sm:flex-row sm:items-end justify-between gap-4',
        className
      )}
    >
      <div className="min-w-0 space-y-1">
        {kicker && (
          <p className="text-sm font-semibold text-navy/80 tracking-[0.01em]">{kicker}</p>
        )}
        <h1 className="font-display text-[1.75rem] sm:text-[2rem] font-extrabold tracking-tight text-navy leading-[1.15]">
          {title}
        </h1>
        {description && (
          <p className="text-sm sm:text-[15px] text-ink-secondary max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </header>
  );
}

// ============================================================================
// SurfaceCard & SectionHeader (Single-Elevation Mediterranean Surfaces)
// ============================================================================
export type SurfaceTone = 'default' | 'cream' | 'brandSoft' | 'navy';

const SURFACE_TONES: Record<SurfaceTone, string> = {
  default: 'bg-surface border border-line text-ink shadow-[0_1px_2px_rgba(23,37,31,0.03)]',
  cream: 'bg-cream border border-cream-line text-ink',
  brandSoft: 'bg-brand-soft border border-brand-line text-ink',
  navy: 'bg-navy border border-navy text-white',
};

export interface SurfaceCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'article' | 'form';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  tone?: SurfaceTone;
}

const CARD_PADDING: Record<NonNullable<SurfaceCardProps['padding']>, string> = {
  none: '',
  sm: 'p-4 sm:p-5',
  md: 'p-5 sm:p-6',
  lg: 'p-6 sm:p-8',
};

export function SurfaceCard({
  as = 'section',
  padding = 'md',
  tone = 'default',
  className,
  children,
  ...props
}: SurfaceCardProps) {
  const Component = as as React.ElementType;
  return (
    <Component
      className={cn('rounded-2xl', SURFACE_TONES[tone], CARD_PADDING[padding], className)}
      {...props}
    >
      {children}
    </Component>
  );
}

export interface SectionHeaderProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  bordered?: boolean;
  className?: string;
}

export function SectionHeader({
  icon,
  title,
  description,
  action,
  bordered = true,
  className,
}: SectionHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row sm:items-center justify-between gap-3',
        bordered && 'pb-4 border-b border-line-subtle',
        className
      )}
    >
      <div className="flex items-start gap-3 min-w-0">
        {icon && (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-soft text-navy">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy leading-snug">
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-sm text-ink-secondary leading-relaxed">
              {description}
            </p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// ============================================================================
// SegmentedControl Primitive
// ============================================================================
export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  shortLabel?: string;
  icon?: React.ComponentType<{ className?: string }>;
  count?: number;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  fullWidthMobile?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidthMobile = false,
  className,
}: SegmentedControlProps<T>) {
  const groupId = useId();
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1 rounded-xl bg-surface-muted p-1 border border-line',
        fullWidthMobile && 'grid w-full sm:w-auto sm:inline-flex',
        className
      )}
      style={
        fullWidthMobile
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((opt) => {
        const active = opt.id === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={cn(
              'relative inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap select-none transition-colors duration-150 active:scale-[0.98] cursor-pointer',
              active ? 'text-navy' : 'text-ink-secondary hover:text-ink'
            )}
          >
            {active && (
              <motion.span
                layoutId={`segmented-active-${groupId}`}
                transition={{ type: 'spring', stiffness: 460, damping: 35 }}
                aria-hidden="true"
                className="absolute inset-0 rounded-lg bg-surface shadow-[0_1px_3px_rgba(11,47,80,0.09)]"
              />
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1.5 min-w-0">
              {Icon && (
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0 transition-colors',
                    active ? 'text-brand' : 'text-ink-muted'
                  )}
                />
              )}
              {opt.shortLabel ? (
                <>
                  <span className="sm:hidden truncate tabular-nums">
                    {opt.shortLabel}
                    {typeof opt.count === 'number' ? ` (${opt.count})` : ''}
                  </span>
                  <span className="hidden sm:inline truncate tabular-nums">
                    {opt.label}
                    {typeof opt.count === 'number' ? ` (${opt.count})` : ''}
                  </span>
                </>
              ) : (
                <span className="truncate tabular-nums">
                  {opt.label}
                  {typeof opt.count === 'number' ? ` (${opt.count})` : ''}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ============================================================================
// Form Field Primitives (Guaranteed 16px text-base to prevent iOS auto-zoom)
// ============================================================================
export const FIELD_BASE_CLASS =
  'w-full min-h-[48px] rounded-xl border border-line-strong bg-surface-subtle px-3.5 text-base text-ink placeholder:text-ink-secondary/80 transition-[background-color,border-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-ink-muted/70 focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none disabled:opacity-55';

export function FieldLabel({
  children,
  htmlFor,
  className,
}: {
  children: React.ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn('block text-sm font-semibold text-navy mb-1.5', className)}
    >
      {children}
    </label>
  );
}

export function FieldInput({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(FIELD_BASE_CLASS, className)} {...props} />;
}

export function FieldSelect({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(FIELD_BASE_CLASS, 'cursor-pointer', className)} {...props}>
      {children}
    </select>
  );
}

export function FieldTextarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(FIELD_BASE_CLASS, 'min-h-[92px] py-3 leading-relaxed resize-y', className)}
      {...props}
    />
  );
}

// ============================================================================
// QuantityStepper Primitive (Unified across Inventory, Meals, Onboarding, Settings)
// ============================================================================
export interface QuantityStepperProps {
  value: number | string;
  unitLabel?: string;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
  accentIncrement?: boolean;
  size?: 'md' | 'lg';
  className?: string;
}

export function QuantityStepper({
  value,
  unitLabel,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
  accentIncrement = false,
  size = 'md',
  className,
}: QuantityStepperProps) {
  const btnSize = size === 'lg' ? 'h-12 w-12' : 'h-11 w-11';
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 rounded-xl bg-surface-subtle border border-line p-1',
        className
      )}
    >
      <button
        type="button"
        onClick={onDecrement}
        aria-label={decrementLabel}
        className={cn(
          btnSize,
          'flex items-center justify-center rounded-lg bg-surface border border-line-strong text-ink hover:bg-brand-soft hover:text-brand-ink hover:border-brand-line active:scale-[0.94] transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] select-none cursor-pointer'
        )}
      >
        <Minus className="h-4 w-4" />
      </button>
      <div className="min-w-[68px] text-center px-1.5">
        <span className="block text-base sm:text-lg font-bold tabular-nums text-navy leading-tight">
          {value}
        </span>
        {unitLabel && (
          <span className="block text-xs font-medium text-ink-secondary leading-tight">
            {unitLabel}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onIncrement}
        aria-label={incrementLabel}
        className={cn(
          btnSize,
          'flex items-center justify-center rounded-lg active:scale-[0.94] transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] select-none cursor-pointer',
          accentIncrement
            ? 'bg-brand text-white hover:bg-brand-hover'
            : 'bg-surface border border-line-strong text-ink hover:bg-brand-soft hover:text-brand-ink hover:border-brand-line'
        )}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

// ============================================================================
// StatusBadge (Unboxed clean semantic text + icon — respects Zero-Pill discipline)
// ============================================================================
export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const STATUS_BADGE_STYLES: Record<StatusTone, string> = {
  neutral: 'text-ink-secondary',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-navy',
};

export function StatusBadge({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: StatusTone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap',
        STATUS_BADGE_STYLES[tone],
        className
      )}
    >
      {icon}
      <span>{children}</span>
    </span>
  );
}

// ============================================================================
// StatusBanner Primitive (Semantic alerts with text + icon, never hue-only)
// ============================================================================
export type BannerTone = 'info' | 'success' | 'warning' | 'danger';

const BANNER_STYLES: Record<BannerTone, string> = {
  info: 'bg-navy-soft border-navy-line text-navy',
  success: 'bg-brand-soft border-brand-line text-brand-ink',
  warning: 'bg-cream border-cream-line text-warning-ink',
  danger: 'bg-danger-soft border-danger-line text-danger',
};

const BANNER_ICONS: Record<BannerTone, React.ComponentType<{ className?: string }>> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: AlertCircle,
};

export function StatusBanner({
  tone = 'info',
  children,
  action,
  className,
  role,
}: {
  tone?: BannerTone;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  role?: 'alert' | 'status';
}) {
  const Icon = BANNER_ICONS[tone];
  return (
    <div
      role={role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}
      className={cn(
        'rounded-2xl border px-4 py-3.5 text-sm flex flex-wrap items-start justify-between gap-3',
        BANNER_STYLES[tone],
        className
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1 leading-relaxed">
        <Icon className="h-5 w-5 shrink-0 mt-0.5" />
        <div className="min-w-0">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// ============================================================================
// EmptyState, ErrorState & LoadingState Primitives
// ============================================================================
export function EmptyState({
  icon,
  title,
  description,
  actions,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl bg-surface border border-line p-8 sm:p-10 text-center flex flex-col items-center',
        className
      )}
    >
      {icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-cream border border-cream-line text-navy">
          {icon}
        </div>
      )}
      <h2 className="font-display text-lg sm:text-xl font-extrabold text-navy">{title}</h2>
      {description && (
        <p className="mt-1.5 text-sm sm:text-[15px] text-ink-secondary max-w-md leading-relaxed">
          {description}
        </p>
      )}
      {actions && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {actions}
        </div>
      )}
    </div>
  );
}

export function ErrorState({
  title = 'No hemos podido completar esta acción',
  description = 'Comprueba tu conexión a internet e inténtalo de nuevo en unos segundos.',
  onRetry,
  retryLabel = 'Volver a intentarlo',
  className,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'rounded-2xl bg-danger-soft/70 border border-danger-line p-6 sm:p-8 text-center flex flex-col items-center',
        className
      )}
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-danger border border-danger-line">
        <AlertCircle className="h-6 w-6" />
      </div>
      <h2 className="font-display text-lg font-extrabold text-ink">{title}</h2>
      <p className="mt-1.5 text-sm sm:text-[15px] text-ink-secondary max-w-md leading-relaxed">
        {description}
      </p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="secondary" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" />
            <span>{retryLabel}</span>
          </Button>
        </div>
      )}
    </div>
  );
}

export function LoadingState({
  label = 'Cargando datos de tu casa...',
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'rounded-2xl bg-surface border border-line p-8 flex flex-col items-center justify-center gap-3 text-center',
        className
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
      <p className="text-sm sm:text-[15px] font-medium text-ink-secondary">{label}</p>
    </div>
  );
}

// ============================================================================
// ModalShell & ConfirmationDialog Primitives (100dvh, body scroll lock, safe-area)
// ============================================================================
export function ModalShell({
  open,
  onClose,
  title,
  subtitle,
  leading,
  maxWidth = 'max-w-xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  maxWidth?: 'max-w-md' | 'max-w-lg' | 'max-w-xl' | 'max-w-2xl';
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-navy/45 backdrop-blur-[2px] p-0 sm:p-4 animate-in fade-in duration-150"
    >
      <div
        className={cn(
          'w-full max-h-[92dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-surface border border-line shadow-[0_20px_50px_rgba(11,47,80,0.22)] animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ease-[var(--ease-drawer)]',
          maxWidth
        )}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <div className="h-1.5 w-10 rounded-full bg-line-strong" />
        </div>

        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 pt-3 sm:pt-5 pb-4 border-b border-line-subtle shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {leading}
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-navy truncate">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs sm:text-sm text-ink-secondary mt-0.5 truncate">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-surface-muted hover:text-ink active:scale-[0.95] transition-[background-color,color,transform] duration-150 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalShell open={open} onClose={onCancel} title={title} maxWidth="max-w-md">
      <div className="space-y-5">
        <p className="text-[15px] text-ink-secondary leading-relaxed">{description}</p>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Un momento...</span>
              </>
            ) : (
              confirmLabel
            )}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

// ============================================================================
// Skeleton Loading Block (Matches real content geometry — zero CLS)
// ============================================================================
export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Cargando contenido"
      className="rounded-2xl bg-surface border border-line p-5 sm:p-6 space-y-4 animate-pulse"
    >
      <div className="h-5 w-2/5 rounded-lg bg-surface-muted" />
      <div className="space-y-2.5">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-4 rounded-lg bg-surface-muted"
            style={{ width: `${92 - i * 14}%` }}
          />
        ))}
      </div>
    </div>
  );
}
