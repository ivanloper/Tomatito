import type { Metadata, Viewport } from 'next';
import { Inter, Nunito_Sans } from 'next/font/google';
import { CasaEnOrdenApp } from '@/components/CasaEnOrdenApp';
import './globals.css';

export const dynamic = 'force-dynamic';

const nunitoSans = Nunito_Sans({
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  variable: '--font-nunito-sans',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: '#0F6B4A',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

function resolveMetadataBase(): URL {
  const candidates = [process.env.APP_URL, 'https://cocina.ai.studio'];
  for (const raw of candidates) {
    if (!raw || raw === 'MY_APP_URL') continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed;
      }
    } catch {
      // Ignore malformed URL env values
    }
  }
  return new URL('https://cocina.ai.studio');
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: 'Mi Casa · Tu ayudante de cocina y hogar',
  description:
    'Asistente doméstico inteligente con Tomatito para gestionar alimentos, despensa, recetas saludables, lista de la compra y supermercados cercanos.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Mi Casa',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'Mi Casa · Tu ayudante de cocina y hogar',
    description:
      'Asistente doméstico inteligente con Tomatito para gestionar alimentos, despensa, recetas saludables, lista de la compra y supermercados cercanos.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Mi Casa · Tu ayudante de cocina y hogar',
    description:
      'Asistente doméstico inteligente con Tomatito para gestionar alimentos, despensa, recetas saludables, lista de la compra y supermercados cercanos.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const mapsApiKey =
    process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';

  return (
    <html lang="es" className={`${nunitoSans.variable} ${inter.variable}`}>
      <body
        suppressHydrationWarning
        className="min-h-[100dvh] antialiased selection:bg-brand/15 selection:text-brand-ink"
      >
        <CasaEnOrdenApp mapsApiKey={mapsApiKey}>{children}</CasaEnOrdenApp>
      </body>
    </html>
  );
}
