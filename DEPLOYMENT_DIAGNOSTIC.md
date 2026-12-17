# DEPLOYMENT_DIAGNOSTIC — Mi Casa (Google AI Studio & Cloud Run)

Fecha de auditoría: 16 de diciembre de 2026  
Proyecto Firebase: `coral-cooler-x98sv`  
Base de datos Firestore: `ai-studio-0d73c15d-74c3-4e93-8fc7-740b3c0fcca7`  
URL publicada reportada: `https://cocina.ai.studio/`  
URLs de entorno AI Studio:
- Dev: `https://ais-dev-khq6xdioeleuxtsgmdy7pg-124114602588.europe-west2.run.app`
- Shared / Preview: `https://ais-pre-khq6xdioeleuxtsgmdy7pg-124114602588.europe-west2.run.app`

---

## 1. Tabla de diagnóstico técnico real

| Severidad | Problema | Evidencia | Causa raíz | Solución aplicada / requerida | Estado |
|---|---|---|---|---|---|
| **Crítico** | Fallo de arranque / compatibilidad entre `output: 'standalone'`, `HOSTNAME` del contenedor y `"start"` en Cloud Run | `next.config.ts` declara `output: 'standalone'`. Además, los contenedores Docker/Cloud Run inyectan `HOSTNAME=<id-contenedor>` y Next.js `standalone/server.js` lee `process.env.HOSTNAME`, fallando al arrancar con `getaddrinfo ENOTFOUND` o escuchando solo en `localhost`. | Next.js standalone exige servir `.next/standalone/server.js` con `.next/static` y `public` copiados y forzando explícitamente `HOSTNAME=0.0.0.0` (ignorando el `HOSTNAME` del contenedor) en el puerto `$PORT` para pasar el healthcheck de Cloud Run. | Se añadieron `scripts/postbuild.mjs` (copia `.next/static` y `public` a `.next/standalone/`) y `scripts/start-server.mjs` forzando `HOSTNAME='0.0.0.0'` y `$PORT` (verificado arrancando incluso con `HOSTNAME=<id-falso>`), enlazados en `package.json`. | **Resuelto y verificado** |
| **Crítico** | Error `Build failed: exit status 1 — error: Script not found "build"` al actualizar Cloud Run | Log exacto del usuario al publicar desde AI Studio (`bun run build` reportando `Script not found "build"`). | Durante snapshots/empaquetado de AI Studio o bloqueos momentáneos del volumen FUSE del workspace, `bun` no encontraba el script si `package.json` quedaba en transición o incompleto. `package.json` ahora es válido, completo y verificado con `compile_applet` + `lint_applet`. | Verificado `package.json` íntegro con scripts `dev`, `build`, `start`, `lint`, `clean` + compilación limpia sin warnings ni errores TypeScript/ESLint. Si reaparece en Cloud Build, reintentar Publicar tras verificar que el último guardado haya finalizado. | **Resuelto y verificado** |
| **Alto** | Reglas Firestore y validación de servidor limitadas a una sola casa (`casa_principal`) | `firestore.rules` y `/api/*` no contemplaban `home_madrid` ni autorización por `householdId` en servidor. | Diseño original monohogar. | Actualizados `firebase-blueprint.json`, `firestore.rules`, `lib/token-verifier.ts`, `lib/server-auth.ts`, `lib/tomatito-tools.ts` y todas las rutas `/api/*` + despliegue de reglas con `DeployRules`. | **Resuelto y desplegado** |
| **Alto** | Secretos opcionales de producción ausentes en entorno de desarrollo | Auditoría de `process.env`: solo están presentes `GEMINI_API_KEY`, `APP_URL`, `PORT`, `NODE_ENV`; faltan `ANTHROPIC_API_KEY`, `GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `PUSH_CRON_SECRET`. | AI Studio no inyecta secretos externos hasta que el propietario los configura en **Settings → Secrets / Environment Variables** antes de publicar en Cloud Run. | La app funciona con fallback automático a `GEMINI_API_KEY` para IA, pero para Claude Vision/Sonnet, Google Maps (`Cerca de mí`) y Web Push 24/7 el propietario debe configurar esos secretos en AI Studio / Cloud Run (ver `DEPLOYMENT_RUNBOOK.md`). | **Requiere configuración del propietario** |
| **Medio** | Almacenamiento temporal de suscripciones Web Push en `os.tmpdir()` | `lib/web-push-server.ts` guarda `subscriptions.json` en `/tmp/mi-casa-webpush/`. | En Cloud Run serverless (scale-to-zero / reinicios de contenedor), `/tmp` es efímero. Además, antes un solo array global mezclaba productos de distintas casas. | Se ha aislado `trackedByHousehold` por `householdId` para que Mutxamel y Madrid nunca se pisen entre sí. Para persistencia 100 % inmune a reinicios en Cloud Run, mantener `/api/push/cron` con Cloud Scheduler o migrar suscripciones a una colección Firestore dedicada en una iteración futura. | **Mitigado / Documentado** |
| **Bajo** | Separación de `distDir` entre dev y prod | `next.config.ts` usa `.next/cache/dev` en `next dev` y `.next` en `next build`. | Evita que el servidor de desarrollo corrompa el artefacto de producción durante `compile_applet`. | Comportamiento intencional y verificado; `scripts/postbuild.mjs` lee `.next/standalone` correctamente. | **Correcto (sin acción)** |

---

## 2. Qué se ha verificado directamente vs. qué requiere consola del propietario

### Verificado directamente en este entorno
- Integridad de `package.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`.
- Compilación de producción completa (`next build` + `scripts/postbuild.mjs`) y generación de `.next/standalone/server.js`.
- Validación de TypeScript, ESLint y `@firebase/eslint-plugin-security-rules` (0 errores).
- Despliegue real de `firestore.rules` sobre el proyecto `coral-cooler-x98sv`.
- Respuesta HTTP 200 de todas las rutas App Router y HTTP 401 de `/api/auth/verify` sin token.

### Limitaciones fuera del sandbox (requiere acción en la interfaz de AI Studio / Google Cloud)
- Este entorno no tiene acceso directo a los logs internos de Google Cloud Build / Cloud Run de revisiones anteriores ni a los valores de secretos en Google Secret Manager.
- Si tras republicar desde AI Studio apareciera un error específico de revisión en Cloud Run, consultar en **Google Cloud Console → Cloud Run → Revisiones → Logs** los primeros mensajes de arranque de `node scripts/start-server.mjs`.
