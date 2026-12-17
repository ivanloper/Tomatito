# SYSTEM_ARCHITECTURE — Mi Casa

## 1. Visión general de la arquitectura

**Mi Casa** es una aplicación full-stack construida sobre **Next.js 15 (App Router)** y **React 19** con **TypeScript**, desplegada en contenedores serverless (**Google Cloud Run / AI Studio**) y respaldada por **Firebase Authentication** y **Cloud Firestore** como única fuente de verdad persistente.

```text
[Navegador / PWA Móvil & Escritorio]
  ├── Next.js App Router (/, /mi-casa, /comidas, /mi-compra, /cerca-de-mi, /ajustes, /mis-casas)
  ├── Firebase Auth SDK (Google Sign-In -> JWT ID Token)
  ├── Cloud Firestore SDK (suscripciones en tiempo real por householdId activo)
  └── fetch('/api/*', { Authorization: 'Bearer <Firebase ID Token>' })
          │
          ▼
[Servidor Next.js (standalone / Cloud Run puerto $PORT)]
  ├── Verificación JWT RS256 contra certificados públicos de Google (lib/token-verifier.ts)
  ├── Autorización de usuario + hogar (lib/server-auth.ts -> assertHouseholdAccess)
  ├── Rutas IA (/api/ai/*) ──► Anthropic Claude (primario) / Google Gemini (respaldo)
  ├── Supermercados (/api/supermarkets) ──► Google Places / Geocoding API
  └── Web Push (/api/push/*) ──► web-push (VAPID) + /api/push/cron
```

---

## 2. Stack técnico verificado

- **Framework**: Next.js `^15.4.9` (`output: 'standalone'`), React `^19.2.1`, TypeScript `^5.9.3`.
- **Estilos y animaciones**: Tailwind CSS v4 (`@tailwindcss/postcss`), `motion` (`motion/react`), `animejs`, `three` (escena 3D ligera / visuales), `lucide-react` para iconografía.
- **Persistencia y autenticación**: `firebase` `^13.4.0` (Auth + Firestore contra instancia `ai-studio-0d73c15d-74c3-4e93-8fc7-740b3c0fcca7` en proyecto `coral-cooler-x98sv`).
- **Inteligencia artificial**: `@anthropic-ai/sdk` (Claude Sonnet 4.5 / Opus 4.5 en servidor) con fallback automático a `@google/genai` (Gemini).
- **Mapas**: `@vis.gl/react-google-maps` + Google Places API en servidor.
- **PWA y notificaciones**: `public/sw.js`, `app/manifest.ts`, `web-push`.

---

## 3. Rutas del App Router

| Ruta | Componente | Responsabilidad |
|---|---|---|
| `/` | `app/page.tsx` → `HomeView` | Pantalla de inicio, resumen de casa activa y accesos directos |
| `/mi-casa` | `app/mi-casa/page.tsx` → `InventoryView` | Inventario, caducidades y escaneo con cámara |
| `/comidas` | `app/comidas/page.tsx` → `MealsView` | Recetas, plan semanal, historial y ¿Qué puedo cocinar? |
| `/mi-compra` | `app/mi-compra/page.tsx` → `ShoppingView` | Lista por pasillos, modo supermercado y tickets |
| `/cerca-de-mi` | `app/cerca-de-mi/page.tsx` → `NearbySupermarketsView` | Supermercados según ubicación de la casa activa |
| `/ajustes` | `app/ajustes/page.tsx` → `SettingsView` | Configuración de casa activa, memoria, alertas y perfil |
| `/mis-casas` | `app/mis-casas/page.tsx` → `MyHomesView` | Gestión y cambio rápido entre Mutxamel y Madrid (solo Iván) |

Todas las rutas comparten el shell autenticado `CasaEnOrdenApp` (`components/CasaEnOrdenApp.tsx`) montado en `app/layout.tsx` para mantener suscripciones en tiempo real, estado de hogar activo y el cajón de **Tomatito** sin recargas bruscas entre pestañas.

---

## 4. Gestión de estado, caché y aislamiento Multi-Casa

Para evitar cualquier fuga de datos entre **Mi Casa · Mutxamel** (`casa_principal`) y **Mi Casa · Madrid** (`home_madrid`):

1. **Suscripciones cancelables por `household.id`**:
   - Cada cambio de hogar ejecuta `unsubscribe()` de todos los listeners de Firestore (`inventory`, `meals`, `weeklyPlan`, `shoppingList`, `purchaseHistory`, `memory/profile`, `conversations/default`).
   - El estado local de colecciones se resetea inmediatamente antes de enganchar los listeners del nuevo hogar, con un flag de cancelación para descartar snapshots tardíos.
2. **Aislamiento de subárbol React mediante `key={household.id}`**:
   - `AssistantDrawer`, `VisionCaptureModal`, `WhatToCookModal`, `CookingModeModal` y las vistas de sección reciben `key` dependiente de `household.id`, garantizando reinicio limpio de borradores, filtros y estados internos al cambiar de casa.
3. **Captura del hogar de origen en operaciones asíncronas**:
   - Todas las llamadas de IA y herramientas de Tomatito capturan `originHouseholdId` al iniciarse y lo envían al servidor. Si el usuario cambia de casa mientras la respuesta está en vuelo, la mutación queda vinculada al hogar de origen o se descarta en interfaz para no mezclar contextos.
4. **Aislamiento de Web Push**:
   - El seguimiento de caducidades en `lib/web-push-server.ts` indexa los productos por `householdId` (`trackedByHousehold`), evitando que sincronizar Madrid borre las alertas de Mutxamel.

---

## 5. Arranque en producción (Cloud Run / Standalone)

- `next.config.ts` compila en modo `output: 'standalone'` con `distDir` separado en desarrollo (`.next/cache/dev`) y producción (`.next`).
- `scripts/postbuild.mjs` copia `.next/static` y `public/` dentro de `.next/standalone/` al finalizar `next build`.
- `scripts/start-server.mjs` enlaza `HOSTNAME=0.0.0.0` y respeta `process.env.PORT || '3000'` ejecutando `.next/standalone/server.js`.
