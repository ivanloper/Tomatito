'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Ha ocurrido un problema inesperado al cargar los datos de tu casa.';
    if (error?.message?.includes('Quota exceeded')) {
      friendly =
        'Se ha alcanzado el límite diario gratuito de consultas en la base de datos. El límite se restablece automáticamente mañana.';
    } else if (error?.message?.includes('Missing or insufficient permissions')) {
      friendly =
        'No se han podido leer o guardar algunos datos por un problema de permisos de sesión. Prueba a recargar o volver a iniciar sesión.';
    }
    return { hasError: true, errorMessage: friendly };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary capturó un error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-8 text-center shadow-[0_2px_10px_rgba(19,35,27,0.05)]">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning">
              <AlertTriangle className="h-7 w-7" />
            </div>
            <h2 className="font-display text-xl font-extrabold text-navy">Algo no ha ido bien</h2>
            <p className="mt-3 text-[15px] text-ink-secondary leading-relaxed">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-6 py-3 text-base font-semibold text-white hover:bg-brand-hover active:scale-[0.97] transition-[background-color,transform] duration-150 cursor-pointer"
            >
              <RotateCcw className="h-5 w-5" />
              <span>Volver a cargar la aplicación</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
