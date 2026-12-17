import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Mi Casa · La Casa en Orden',
    short_name: 'Mi Casa',
    description:
      'Asistente doméstico sencillo para controlar alimentos, despensa, comidas semanales, lista de la compra y supermercados cercanos.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'portrait',
    background_color: '#F6F7F4',
    theme_color: '#0F6B4A',
    lang: 'es-ES',
    categories: ['food', 'lifestyle', 'utilities'],
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Mi casa',
        short_name: 'Mi casa',
        description: 'Consultar qué tienes en casa',
        url: '/mi-casa',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: '¿Qué cocinamos?',
        short_name: 'Comidas',
        description: 'Ver recetas y menú semanal',
        url: '/comidas',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Mi compra',
        short_name: 'Compra',
        description: 'Abrir tu lista de la compra',
        url: '/mi-compra',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
