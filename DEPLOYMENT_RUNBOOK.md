# DEPLOYMENT_RUNBOOK — Mi Casa

Guía operativa reproducible para compilar, validar, desplegar reglas de Firestore y publicar **Mi Casa** en Google AI Studio / Cloud Run.

---

## 1. Requisitos previos y secretos en AI Studio / Cloud Run

Configurar en **AI Studio → Settings → Secrets / Environment Variables** (sin añadir jamás claves al repositorio ni al cliente):

| Variable | Obligatoria | Función |
|---|---|---|
| `GEMINI_API_KEY` | Sí (provista por AI Studio) | Respaldo automático de IA si falta Anthropic |
| `ANTHROPIC_API_KEY` | Recomendada | Motor principal de Tomatito, recetas, plan semanal y Claude Vision |
| `GOOGLE_MAPS_API_KEY` | Recomendada | Búsqueda de supermercados cercanos (`/api/supermarkets`) |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Opcional | Mapa interactivo en cliente en `/cerca-de-mi` (restringir por HTTP referrer a `https://cocina.ai.studio/*` y dominios AI Studio) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Opcional | Notificaciones Web Push 24/7 por caducidades |
| `PUSH_CRON_SECRET` | Opcional | Token Bearer para invocar `/api/push/cron` desde Cloud Scheduler |

> **Dominios autorizados en Firebase Auth**: comprobar en *Firebase Console → Authentication → Settings → Authorized domains* que están incluidos `cocina.ai.studio` y los dominios `*.run.app` activos.

---

## 2. Flujo reproducible de validación previa a publicar

1. **Validar reglas y código (`lint`)**:
   ```bash
   npm run lint
   ```
   Debe terminar con **0 errores** (incluye `@firebase/eslint-plugin-security-rules` sobre `firestore.rules`).

2. **Compilar artefacto de producción standalone (`build`)**:
   ```bash
   npm run build
   ```
   Ejecuta `next build` y `node scripts/postbuild.mjs`, verificando que existan:
   - `.next/standalone/server.js`
   - `.next/standalone/.next/static/`
   - `.next/standalone/public/`

3. **Desplegar reglas de Firestore**:
   - Desde AI Studio: ejecutar el despliegue de `firestore.rules` contra el proyecto `coral-cooler-x98sv` (`DeployRules`).
   - Verificar que no haya errores de sintaxis ni desajustes respecto a `firebase-blueprint.json`.

4. **Publicar en Cloud Run desde AI Studio**:
   - Pulsar **Deploy / Publish** en la interfaz de AI Studio.
   - Cloud Run ejecutará `npm run build` y arrancará con `npm run start` (`node scripts/start-server.mjs`), enlazado a `0.0.0.0:$PORT`.

---

## 3. Smoke Test tras publicación (`https://cocina.ai.studio/`)

1. **Acceso anónimo bloqueado en API**:
   - `GET /api/auth/verify` sin cabecera `Authorization` debe responder `401`.
2. **Inicio de sesión como `ivanlopezh92@gmail.com`**:
   - Comprobar que abre **Mi Casa · Mutxamel** con el 100 % de sus datos intactos.
   - Comprobar que aparece el selector de casa en la cabecera, en `/ajustes` y en `/mis-casas`.
   - Cambiar a **Mi Casa · Madrid**: verificar inventario vacío, lista vacía, Tomatito vacío, y que `Cerca de mí` usa `Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España`.
   - Recargar la página: verificar que recuerda **Mi Casa · Madrid** (persistido en `/users/{uid}.activeHouseId`).
   - Volver a **Mi Casa · Mutxamel**: verificar todos los productos y tickets intactos.
3. **Inicio de sesión como `terehecos.th@gmail.com`**:
   - Comprobar que accede directamente a **Mi Casa · Mutxamel** con su experiencia habitual intacta.
   - Verificar que NO ve el selector de casas ni `Mi Casa · Madrid`, y que cualquier intento directo a `home_madrid` queda bloqueado.

---

## 4. Plan de rollback

- **Código / Cloud Run**: desde Google Cloud Run → **Revisions**, redirigir el 100 % del tráfico a la revisión estable anterior en menos de 1 minuto.
- **Datos en Firestore**: la migración Multi-Casa es **100 % aditiva y no destructiva** (`casa_principal` conserva todos sus documentos intactos), por lo que un rollback de código nunca pierde datos de Mutxamel.
- **Reglas de Firestore**: restaurar versión anterior desde Firebase Console → Firestore → Rules → History si fuese necesario.
