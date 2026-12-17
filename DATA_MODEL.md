# DATA_MODEL — Mi Casa

## 1. Infraestructura de base de datos

- **Proyecto Firebase**: `coral-cooler-x98sv`
- **Base de datos Cloud Firestore**: `ai-studio-0d73c15d-74c3-4e93-8fc7-740b3c0fcca7` (Enterprise / nombrada en `firebase-applet-config.json`).
- **Principio rector**: Firebase es la única fuente de verdad persistente. No se duplica el proyecto ni se crean bases de datos paralelas.

---

## 2. Jerarquía de colecciones Multi-Casa

```text
/users/{userId}
  ├── uid, householdId, activeHouseId?, displayName, personalNotes?, createdAt, updatedAt

/households/{householdId}                          # 'casa_principal' (Mutxamel) | 'home_madrid' (Madrid)
  ├── id, ownerId, name, slug?, city?, address?, country?, timezone?
  ├── memberName, peopleCount, dietaryPreferences, allergies, dislikedFoods
  ├── defaultLocation, repeatIntervalDays, onboardingCompleted, createdAt, updatedAt
  │
  ├── /members/{memberUid}                         # Miembros autorizados (owner | member)
  ├── /inventory/{itemId}                          # Productos de alimentación y hogar
  ├── /meals/{mealId}                              # Historial de comidas cocinadas
  ├── /weeklyPlan/{planId}                         # Planificación semanal (lunes-domingo)
  ├── /shoppingList/{itemId}                       # Lista de la compra por pasillo
  ├── /purchaseHistory/{purchaseId}                # Compras completadas y tickets escaneados
  ├── /receiptPhotos/{purchaseId}                  # Fotografías comprimidas de tickets (<= 420 KB)
  ├── /memory/profile                              # Memoria doméstica de Tomatito del hogar
  └── /conversations/default                       # Conversación persistente de Tomatito del hogar
```

---

## 3. Detalle de entidades clave

### 3.1. `/users/{userId}` (`UserProfile`)
- **Acceso**: estrictamente privado del propio usuario (`request.auth.uid == userId`).
- **Campos**:
  - `uid`: identificador Firebase Auth.
  - `householdId`: último hogar activo (compatibilidad histórica).
  - `activeHouseId` *(opcional)*: último hogar seleccionado (`casa_principal` o `home_madrid` para Iván; solo `casa_principal` para Tere).
  - `displayName`: nombre visible del usuario.
  - `personalNotes` *(opcional, máx. 600 caracteres)*: preferencias personales generales de Iván compartidas entre sus casas sin mezclar inventarios ni memorias domésticas.
  - `createdAt`, `updatedAt`: `Timestamp` del servidor.

### 3.2. `/households/{householdId}` (`Household`)
- **`casa_principal` — Mi Casa · Mutxamel**:
  - Preserva el ID original para mantener el 100 % de las subcolecciones existentes sin migración destructiva.
  - Metadatos enriquecidos de forma no destructiva: `slug: "home_alicante"`, `city: "Mutxamel"`, `country: "España"`, `timezone: "Europe/Madrid"`, `defaultLocation: "Mutxamel, Alicante, España"` (solo si estaba vacío).
- **`home_madrid` — Mi Casa · Madrid**:
  - Creado de forma idempotente exclusivamente cuando inicia sesión `ivanlopezh92@gmail.com`.
  - Metadatos: `name: "Mi Casa · Madrid"`, `slug: "home_madrid"`, `city: "Madrid"`, `address: "Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España"`, `defaultLocation: "Calle de Alfonso Paso 7, Ciudad Lineal, Madrid, España"`, `country: "España"`, `timezone: "Europe/Madrid"`.
  - Nace completamente vacío (0 productos, 0 lista de compra, 0 historial, 0 menús, memoria vacía).

### 3.3. Subcolecciones por hogar
Todos los documentos dentro de `/households/{householdId}/*` incluyen `householdId`, `ownerId` y `memberIds` validados por `firestore.rules`:
- **`inventory`**: nombre, categoría, grupo (`alimentacion` | `hogar`), cantidad, unidad, ubicación (`nevera`, `congelador`, `despensa`, `armario`, `otro`), mínimo, `purchaseDate`, `expiryDate`, `expiryType`, `expiryEstimated`, notas.
- **`shoppingList`**: nombre, pasillo (`ShoppingCategory`), cantidad, unidad, origen (`inventario` | `receta` | `manual`), `inventoryItemId`, `purchased`, notas.
- **`weeklyPlan`**: `weekStart`, `dayOfWeek`, `slot`, `dishName`, `prepTime`, `servings`, `ingredients`, `missingIngredients`, `steps`, `imageCategory`, `status` (`pendiente` | `aceptado` | `cocinado`).
- **`meals`**: `dishName`, `mealDate`, `mealType`, `mainIngredients`, `servings`, `recipeSummary`, `imageCategory`.
- **`purchaseHistory`**: tipo (`ticket` | `lista`), fecha, hora, `itemCount`, `itemsSummary`, tienda, dirección, importe total, `taxBreakdown`, `hasReceiptPhoto`, etc.
- **`receiptPhotos`**: documento separado por `purchaseId` con `imageDataUrl` comprimido (`data:image/(jpeg|webp|png);base64,...`, máx. `420000` caracteres) para evitar sobrecargar lecturas del listado de historial y mantener coste cero sin activar Firebase Storage de pago.
- **`memory/profile`**: platos favoritos, evitados, estilo de cocina, básicos habituales, tiempo disponible, presupuesto, preferencias de menú y frecuencia proactiva de Tomatito.
- **`conversations/default`**: últimos mensajes de la conversación con Tomatito del hogar activo (acotado a máx. 40 mensajes), permitiendo continuidad entre sesiones y dispositivos con aislamiento total entre Mutxamel y Madrid.

---

## 4. Nota sobre almacenamiento de archivos (Storage vs Firestore)
`firebase-applet-config.json` declara `storageBucket: "coral-cooler-x98sv.firebasestorage.app"`, pero la aplicación almacena las fotos de tickets comprimidas en `/households/{householdId}/receiptPhotos/{purchaseId}` con validación estricta de tamaño y MIME en `firestore.rules`. Esto mantiene la arquitectura 100 % funcional dentro del plan actual sin activar facturación adicional ni dependencias externas.
