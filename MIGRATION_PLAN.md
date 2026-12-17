# MIGRATION_PLAN — Expansión Multi-Casa (Cero Pérdida de Datos)

## 1. Objetivo

Incorporar un segundo hogar completamente independiente (**Mi Casa · Madrid**, `home_madrid`) bajo la cuenta de **Iván** (`ivanlopezh92@gmail.com`) preservando al 100 % todos los datos, historial, tickets, fotos, menús y memoria de **Mi Casa · Mutxamel** (`casa_principal`), sin alterar en absoluto el acceso ni la experiencia de **Tere** (`terehecos.th@gmail.com`).

---

## 2. Estrategia técnica: Preservación de ID + Alta Aditiva Idempotente

En lugar de mover o clonar colecciones (lo que introduciría riesgo de pérdida de datos o ruptura de referencias), se aplica una estrategia **aditiva e idempotente**:

1. **Hogar 1 — `Mi Casa · Mutxamel` conserva su ID real `casa_principal`**:
   - Todas las subcolecciones existentes (`/households/casa_principal/inventory`, `shoppingList`, `meals`, `weeklyPlan`, `purchaseHistory`, `receiptPhotos`, `memory/profile`) permanecen en su ubicación exacta con sus IDs y timestamps originales.
   - Cuando un usuario autorizado inicia sesión, `ensureUserAndHousehold()` comprueba si faltan los nuevos campos descriptivos opcionales en `casa_principal` y únicamente los completa si están vacíos:
     - `slug`: `'home_alicante'`
     - `city`: `'Mutxamel'`
     - `country`: `'España'`
     - `timezone`: `'Europe/Madrid'`
     - `defaultLocation`: `'Mutxamel, Alicante, España'` *(solo si estaba vacío)*
     - Si el nombre era el genérico inicial `'Mi Casa'`, lo actualiza suavemente a `'Mi Casa · Mutxamel'` *(si ya fue personalizado por los usuarios, se respeta)*.
2. **Hogar 2 — `Mi Casa · Madrid` se crea con ID estable `home_madrid`**:
   - Se crea **únicamente** cuando inicia sesión `ivanlopezh92@gmail.com` y solo si `/households/home_madrid` todavía no existe (100 % idempotente).
   - Se escribe en un único `writeBatch` atómico junto con `/households/home_madrid/members/{ivanUid}` (`role: 'owner'`), cumpliendo las reglas de seguridad de Firestore.
   - Valores iniciales:
     - `name`: `'Mi Casa · Madrid'`
     - `slug`: `'home_madrid'`
     - `city`: `'Madrid'`
     - `address`: `'Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España'`
     - `defaultLocation`: `'Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España'`
     - `country`: `'España'`
     - `timezone`: `'Europe/Madrid'`
     - `onboardingCompleted`: `true`
   - **No copia ningún dato** desde `casa_principal`: inventario, lista de compra, tickets, recetas, plan semanal, historial, memoria y conversaciones nacen completamente vacíos.
3. **Preferencia de casa activa en `/users/{uid}`**:
   - Se añade el campo opcional `activeHouseId` junto al `householdId` existente.
   - Para `terehecos.th@gmail.com` siempre apunta exclusivamente a `casa_principal`.
   - Para `ivanlopezh92@gmail.com` guarda su última casa seleccionada (`casa_principal` o `home_madrid`) y se sincroniza entre dispositivos.

---

## 3. Orden seguro de despliegue

1. Actualizar `firebase-blueprint.json` y `firestore.rules` (validado con `npm run lint`).
2. Desplegar `firestore.rules` **antes** de activar llamadas de cliente a `home_madrid` y `conversations/default`.
3. Compilar y publicar la nueva versión de la aplicación (`npm run build` + Publish).
4. Iniciar sesión con `ivanlopezh92@gmail.com`: la app detecta `casa_principal` existente, completa metadatos faltantes de Mutxamel sin tocar subcolecciones y crea `home_madrid` vacía en el mismo instante.

---

## 4. Verificación post-migración y reversibilidad

- **Cero duplicaciones**: la comprobación de existencia (`!madridSnap.exists()`) garantiza que recargas o múltiples sesiones nunca creen hogares duplicados.
- **Reversibilidad inmediata**: si en algún momento se quisiera desactivar `home_madrid`, basta con volver a seleccionar `casa_principal` o revertir el despliegue; ningún documento de `casa_principal` fue movido ni eliminado.
