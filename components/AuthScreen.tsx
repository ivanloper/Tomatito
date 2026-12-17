'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { signInWithPopup } from 'firebase/auth';
import { Lock, Loader2, ChefHat, ShoppingCart, Refrigerator } from 'lucide-react';
import { auth, googleProvider } from '@/lib/firebase';
import { PWAInstallButton } from './PWAInstallButton';
import { TomatitoAvatar } from './TomatitoAvatar';
import { Button, StatusBanner } from './ui/primitives';

interface AuthScreenProps {
  deniedMessage?: string;
  onClearDenied?: () => void;
}

export function AuthScreen({ deniedMessage = '', onClearDenied }: AuthScreenProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const visibleError = deniedMessage || errorMsg;

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    onClearDenied?.();
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('Error al iniciar sesión con Google:', err);
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg(
          'Has cerrado la ventana antes de terminar. Pulsa el botón cuando quieras volver a intentarlo.'
        );
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg(
          'El navegador ha bloqueado la ventana de acceso. Permite las ventanas emergentes para entrar.'
        );
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'este dominio';
        setErrorMsg(
          `El dominio "${host}" todavía no está autorizado en Firebase Authentication. Añádelo en Firebase Console > Authentication > Settings > Authorized domains.`
        );
      } else {
        setErrorMsg(
          'No se ha podido iniciar sesión en este momento. Comprueba tu conexión e inténtalo de nuevo.'
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100svh] bg-canvas text-ink flex flex-col justify-between">
      <header className="w-full border-b border-line bg-surface/94 backdrop-blur-md pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 h-[60px]">
          <div className="flex items-center gap-2.5">
            <Image
              src="/logo-mi-casa.jpg"
              alt="Logotipo de Mi Casa"
              width={36}
              height={36}
              className="h-9 w-9 rounded-xl object-cover border border-line"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-extrabold tracking-tight text-navy whitespace-nowrap">
              Mi Casa
            </span>
          </div>
          <PWAInstallButton variant="compact" />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full overflow-hidden rounded-3xl border border-line bg-surface shadow-[0_4px_24px_rgba(11,47,80,0.06)] grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Editorial Mediterranean kitchen photography */}
          <div className="relative lg:col-span-6 aspect-[16/10] lg:aspect-auto lg:min-h-[460px] bg-cream overflow-hidden">
            <Image
              src="/images/hero-kitchen.jpg"
              alt="Cocina mediterránea luminosa con alimentos frescos y aceite de oliva"
              fill
              priority
              sizes="(max-width: 1024px) 100vw, 50vw"
              referrerPolicy="no-referrer"
              className="object-cover"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-navy/75 via-navy/20 to-transparent"
            />
            <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 text-white space-y-2">
              <div className="flex items-center gap-2.5">
                <TomatitoAvatar size={36} className="shrink-0" />
                <span className="text-sm font-semibold text-cream">Con Tomatito, tu ayudante</span>
              </div>
              <p className="font-display text-xl sm:text-2xl font-extrabold leading-snug">
                Tu cocina, tu despensa y tu compra en un solo lugar.
              </p>
            </div>
          </div>

          {/* Clean private login card */}
          <section className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-brand-soft p-1.5 border border-brand-line">
                  <Image
                    src="/logo-mi-casa.jpg"
                    alt="Logotipo de Mi Casa"
                    width={56}
                    height={56}
                    priority
                    className="h-full w-full rounded-xl object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-navy leading-tight">
                    Bienvenido a Mi Casa
                  </h1>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
                    <Lock className="h-4 w-4 text-brand shrink-0" />
                    <span>Acceso privado familiar</span>
                  </p>
                </div>
              </div>

              <ul className="space-y-3 pt-1 text-sm sm:text-[15px] text-ink-secondary">
                <li className="flex items-start gap-3">
                  <ChefHat className="h-5 w-5 text-brand shrink-0 mt-0.5" />
                  <span>Haz una foto a tus alimentos y descubre recetas saludables paso a paso.</span>
                </li>
                <li className="flex items-start gap-3">
                  <Refrigerator className="h-5 w-5 text-navy shrink-0 mt-0.5" />
                  <span>Lleva al día tu nevera, despensa y fechas de caducidad sin esfuerzo.</span>
                </li>
                <li className="flex items-start gap-3">
                  <ShoppingCart className="h-5 w-5 text-brand shrink-0 mt-0.5" />
                  <span>Organiza tu lista de la compra y escanea tus tickets del súper.</span>
                </li>
              </ul>
            </div>

            <div className="space-y-4">
              {visibleError && (
                <StatusBanner tone="danger" className="text-left">
                  {visibleError}
                </StatusBanner>
              )}

              <Button
                variant="primary"
                size="lg"
                fullWidth
                disabled={loading}
                onClick={handleGoogleLogin}
                className="min-h-[54px] text-base rounded-2xl"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span>Comprobando acceso...</span>
                  </>
                ) : (
                  <span>Entrar con Google</span>
                )}
              </Button>

              <p className="text-xs text-ink-secondary leading-relaxed text-center">
                Esta aplicación es privada y no admite registros públicos. Solo las cuentas autorizadas pueden acceder a los datos del hogar.
              </p>
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t border-line bg-surface py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-6xl px-5 text-center text-xs text-ink-secondary">
          Mi Casa · Tu ayudante de cocina y hogar · Entorno privado
        </div>
      </footer>
    </div>
  );
}
