# SECURITY_MODEL — Mi Casa

## 1. Modelo de confianza y control de acceso

**Mi Casa** es una aplicación estrictamente privada. La seguridad se aplica en **defensa en profundidad** en tres capas independientes:

1. **Autenticación criptográfica en cliente y servidor**:
   - Solo se acepta `google.com` como proveedor de Firebase Authentication con `email_verified == true`.
   - Todas las rutas `/api/*` protegidas exigen `Authorization: Bearer <Firebase ID Token>`.
   - `lib/token-verifier.ts` verifica la firma **RS256** del token contra los certificados públicos X.509 de Google (`securetoken@system.gserviceaccount.com`), comprueba `aud`, `iss`, `sub`, `exp`, `iat`, `auth_time`, `sign_in_provider`, `email_verified` y la allowlist privada sin requerir claves privadas de Firebase Admin SDK.
2. **Autorización Multi-Casa en base de datos (`firestore.rules`)**:
   - Regla global de denegación por defecto (`match /{document=**} { allow read, write: if false; }`).
   - `isAuthorizedUser()` restringe el acceso a las dos cuentas autorizadas verificadas por Google.
   - `isIvan()` identifica únicamente a `ivanlopezh92@gmail.com`.
   - `isAllowedHousehold(householdId)`:
     - `casa_principal` (Mutxamel): accesible por `ivanlopezh92@gmail.com` y `terehecos.th@gmail.com`.
     - `home_madrid` (Madrid): accesible **únicamente** por `ivanlopezh92@gmail.com`.
   - Las consultas `allow list` en todas las subcolecciones comprueban explícitamente `canListHouseholdDoc(existing().householdId)`, impidiendo que una consulta maliciosa o de otra cuenta enumere documentos de `home_madrid`.
   - Validación estricta de esquemas (`hasAll`, `hasOnly`, tipos, longitudes máximas, enums, inmutabilidad de `id`, `householdId`, `ownerId` y `createdAt`, y `updatedAt == request.time`).
3. **Autorización Multi-Casa en servidor (`/api/*`)**:
   - `lib/server-auth.ts` expone `assertHouseholdAccess(user, householdId)`.
   - Ninguna ruta `/api/ai/*` o `/api/push/sync` acepta un `householdId` no autorizado para el email autenticado (devuelve HTTP `403`).
   - Las acciones pendientes de Tomatito (`PendingOperation` en `lib/tomatito-tools.ts`) quedan ligadas a `userEmail` + `householdId` + `operationId` con caducidad de 10 minutos, impidiendo que una confirmación se ejecute sobre otro hogar o por otro usuario.

---

## 2. Matriz de permisos por cuenta

| Recurso | `ivanlopezh92@gmail.com` | `terehecos.th@gmail.com` | Cualquier otro usuario |
|---|---|---|---|
| `/users/{propioUid}` | Lectura y escritura propia | Lectura y escritura propia | Denegado |
| `/users/{otroUid}` | Denegado | Denegado | Denegado |
| `/households/casa_principal/**` | Lectura y escritura | Lectura y escritura | Denegado |
| `/households/home_madrid/**` | Lectura y escritura | **Denegado** | Denegado |
| `/api/*` con `householdId=casa_principal` | Permitido | Permitido | HTTP 401 / 403 |
| `/api/*` con `householdId=home_madrid` | Permitido | **HTTP 403** | HTTP 401 / 403 |

---

## 3. Gestión de secretos y variables de entorno

- **Nunca** se incluyen claves privadas ni API keys en el código fuente ni en `NEXT_PUBLIC_*` (salvo la clave de navegador de Google Maps restringida por HTTP referrer si se configura `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`).
- Claves estrictamente de servidor:
  - `ANTHROPIC_API_KEY` (IA principal)
  - `GEMINI_API_KEY` (IA respaldo)
  - `GOOGLE_MAPS_API_KEY` (Places / Geocoding en servidor)
  - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_CRON_SECRET` (notificaciones push)
- Las cabeceras HTTP de `next.config.ts` aplican `X-Content-Type-Options: nosniff` y `Referrer-Policy: strict-origin-when-cross-origin`.
- La validación estática de reglas se ejecuta en cada verificación mediante `@firebase/eslint-plugin-security-rules` (`npm run lint`).
