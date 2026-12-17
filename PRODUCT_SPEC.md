# PRODUCT_SPEC — Mi Casa

## 1. Propósito del producto
**Mi Casa** es una aplicación web privada (PWA) diseñada para la gestión integral de alimentación, inventario doméstico, lista de la compra, tickets escaneados, planificación semanal de comidas, modo cocina guiado, supermercados cercanos y asistencia conversacional inteligente (**Tomatito**).

Su diseño prioriza la máxima claridad, tipografía legible, controles accesibles (incluyendo personas mayores y baja alfabetización digital) y cero fricción tanto en móvil como en escritorio.

---

## 2. Arquitectura Multi-Casa (Hogares independientes)

La aplicación soporta múltiples hogares completamente independientes bajo una única cuenta autorizada (Iván), manteniendo intacta la experiencia de hogar único para Tere:

| Hogar | ID en Firestore | Nombre visible | Ubicación principal | Usuarios autorizados | Estado inicial |
|---|---|---|---|---|---|
| **Hogar 1** | `casa_principal` | **Mi Casa · Mutxamel** | Mutxamel, Alicante, España | `ivanlopezh92@gmail.com`, `terehecos.th@gmail.com` | Conserva el 100 % de los datos existentes |
| **Hogar 2** | `home_madrid` | **Mi Casa · Madrid** | Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España | Exclusivamente `ivanlopezh92@gmail.com` | 100 % vacío e independiente |

### Reglas funcionales del modo Multi-Casa
- `terehecos.th@gmail.com` solo tiene acceso a **Mi Casa · Mutxamel** (`casa_principal`). No ve el selector de casas, ni la pantalla de Madrid, ni puede acceder a ningún dato o endpoint de `home_madrid`.
- `ivanlopezh92@gmail.com` dispone de:
  - **Selector rápido de casa en la cabecera** (`¿En qué casa estás?`).
  - **Selector de casa en Ajustes** (`/ajustes`).
  - **Pantalla dedicada `/mis-casas`** para alternar hogar y revisar su ubicación.
  - **Persistencia de la última casa seleccionada** en `/users/{uid}.activeHouseId` para recordar la elección entre recargas y dispositivos.
- Al cambiar de casa se limpian inmediatamente las listas en memoria, se cancelan suscripciones anteriores y se recarga todo el ecosistema de la casa destino (inventario, lista de compra, tickets, historial, plan semanal, comidas, memoria doméstica, conversación de Tomatito y ubicación de supermercados).

---

## 3. Inventario completo de módulos y flujos

### A. Autenticación y acceso privado
- Inicio de sesión exclusivo con **Google Sign-In** (Firebase Authentication).
- Allowlist privada verificada tanto en reglas de Firestore como en servidor (`/api/auth/verify` mediante verificación criptográfica RS256 del JWT de Firebase).
- Cuentas fuera de la allowlist reciben bloqueo inmediato con cierre de sesión automático.

### B. Inicio (`/`)
- Hero superior con resumen visual del hogar activo, acceso directo al asistente **Tomatito** y cuadrícula 2×2 de módulos principales (`Mi Casa`, `Comidas`, `Mi compra`, `Cerca de mí`).
- Bloque inferior editorial con tarjetas de estado rápido (alertas de caducidad, resumen de despensa y accesos rápidos a **¿Qué puedo cocinar?**, **Escanear con cámara** y **Modo cocina**).

### C. Mi Casa — Inventario (`/mi-casa`)
- Gestión de productos de alimentación y hogar organizados por ubicación (`Nevera`, `Congelador`, `Despensa`, `Armario`, `Otro lugar`) y estado de stock (`Disponible`, `Queda poco`, `Agotado`).
- Control de fechas de caducidad y consumo preferente con alertas visuales por urgencia.
- Alta manual, catálogo rápido de productos comunes, edición rápida de cantidades (+/-), borrado y envío automático a la lista de compra cuando baja del mínimo.
- **Captura por cámara / foto** (`VisionCaptureModal`): escaneo de productos físicos o tickets de compra mediante Claude Vision (con respaldo Gemini).

### D. Comidas y Planificador Semanal (`/comidas`)
- Sugerencias de recetas basadas en el inventario real de la casa activa (priorizando caducidades próximas).
- **Planificador semanal** (lunes a domingo: desayuno, comida, cena) con generación automática, sustitución individual de platos, aceptación y marcado como cocinado.
- **¿Qué puedo cocinar?** (`WhatToCookModal`): subida de múltiples fotos de ingredientes + cruce con inventario real + handoff opcional a Tomatito.
- **Modo cocina** (`CookingModeModal`): vista paso a paso a pantalla limpia, ingredientes, temporizador/ritmo cómodo y descuento opcional de ingredientes al finalizar.
- Historial de comidas cocinadas (`meals`) respetando el intervalo de no repetición configurado.

### E. Mi Compra y Tickets (`/mi-compra`)
- Lista inteligente agrupada por pasillos de supermercado (`Fruta y verdura`, `Carnicería`, `Pescadería`, `Lácteos`, `Despensa`, `Congelados`, `Limpieza`, `Higiene`, `Otros`).
- **Modo supermercado** con checkboxes grandes táctiles para marcar productos mientras se compra.
- Cierre de compra con transferencia directa al inventario y guardado en historial (`purchaseHistory`).
- **Archivo de tickets escaneados** con metadatos fiscales (tienda, dirección, fecha, importe, IVA) y foto comprimida consultable y ampliable (`receiptPhotos`).

### F. Cerca de mí — Supermercados cercanos (`/cerca-de-mi`)
- Integración con **Google Maps Platform** y Places API (`/api/supermarkets`).
- Toma automáticamente como ubicación base la dirección del hogar activo (`Mutxamel, Alicante` o `Calle de Alfonso Paso 7, Ciudad Lineal, Madrid`).
- Permite usar GPS puntual del dispositivo sin sobrescribir ni contaminar la dirección guardada del hogar.
- Muestra distancia, horario de apertura hoy, valoración y enlace de indicaciones.

### G. Asistente Tomatito (`AssistantDrawer`)
- Asistente conversacional siempre accesible desde el botón flotante/cabecera.
- Un único asistente con **memoria doméstica separada por hogar** (`/households/{householdId}/memory/profile`), **historial de conversación separado por hogar** (`/households/{householdId}/conversations/default`) y **preferencias personales de Iván** (`/users/{uid}.personalNotes`).
- 20 herramientas clasificadas en 3 niveles de riesgo, con confirmación humana obligatoria para cualquier mutación destructiva o modificación de inventario/compra/menú.

### H. Ajustes (`/ajustes`) y Mis Casas (`/mis-casas`)
- Edición de nombre del hogar, ubicación/dirección por defecto, número de personas, preferencias alimentarias, alergias, alimentos evitados, días sin repetir plato y memoria doméstica de Tomatito.
- Gestión de alertas locales y notificaciones push Web Push (VAPID) por caducidades próximas.
- Para Iván: selector de hogar activo y campo de notas personales transversales.

---

## 4. Matriz de control de regresiones

| Flujo crítico | Hogar Mutxamel | Hogar Madrid | Cuenta Tere |
|---|---|---|---|
| Login Google + verificación servidor | Requerido | Requerido | Requerido |
| Lectura/escritura de inventario | Aislado en `casa_principal` | Aislado en `home_madrid` | Solo `casa_principal` |
| Lista de compra + tickets + fotos | Aislado en `casa_principal` | Aislado en `home_madrid` | Solo `casa_principal` |
| Plan semanal + recetas + modo cocina | Aislado en `casa_principal` | Aislado en `home_madrid` | Solo `casa_principal` |
| Tomatito chat + memoria + herramientas | Contexto `casa_principal` | Contexto `home_madrid` | Solo `casa_principal` |
| Supermercados cercanos | Ubicación Mutxamel | Ubicación Madrid | Ubicación Mutxamel |
| Selector de casas / `/mis-casas` | Visible (Iván) | Visible (Iván) | Oculto y bloqueado en API/DB |
