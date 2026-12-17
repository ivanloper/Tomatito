import Link from 'next/link';
import { Home } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center py-16 px-4 text-center">
      <div className="w-16 h-16 rounded-2xl bg-brand-soft text-brand flex items-center justify-center mb-4">
        <Home className="w-8 h-8" />
      </div>
      <h1 className="font-display text-2xl font-bold text-ink mb-2">Página no encontrada</h1>
      <p className="text-sm text-ink-secondary max-w-sm mb-6 leading-relaxed">
        No hemos podido encontrar el apartado que buscabas. Puedes volver al inicio de Mi Casa.
      </p>
      <Link
        href="/"
        className="inline-flex min-h-[44px] items-center gap-2 px-5 py-2.5 rounded-xl bg-brand text-white font-semibold text-sm hover:bg-brand-hover transition-colors"
      >
        <Home className="w-4 h-4" />
        <span>Volver al inicio</span>
      </Link>
    </div>
  );
}
