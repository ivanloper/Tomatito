# AI_ASSISTANT_SPEC — Tomatito (Mi Casa)

## 1. Identidad y arquitectura de IA

**Tomatito** es el asistente doméstico inteligente integrado en **Mi Casa**.
- **Proveedor primario**: Anthropic Claude (`@anthropic-ai/sdk`, Sonnet para conversación/herramientas/visión rápida y Opus opcional para planificación compleja).
- **Proveedor de respaldo**: Google Gemini (`@google/genai`), activado automáticamente si `ANTHROPIC_API_KEY` no está disponible o falla temporalmente.
- **Ejecución 100 % en servidor**: todas las llamadas se realizan exclusivamente desde rutas `app/api/ai/*`, autenticadas mediante Firebase ID Token (`Bearer`) y validadas contra `assertHouseholdAccess(user, householdId)`.

---

## 2. Un asistente, memorias y conversaciones separadas

Tomatito mantiene la misma personalidad cercana, clara y útil en toda la aplicación, pero **separa estrictamente el contexto por hogar**:

| Capa de memoria | Ruta en Firestore | Alcance |
|---|---|---|
| **Preferencias personales de Iván** | `/users/{uid}.personalNotes` | Compartida entre Mutxamel y Madrid solo para Iván (gustos generales, estilo personal). |
| **Memoria doméstica Mutxamel** | `/households/casa_principal/memory/profile` | Exclusiva de **Mi Casa · Mutxamel** (platos favoritos, tiempo de cocina, presupuesto, básicos). |
| **Memoria doméstica Madrid** | `/households/home_madrid/memory/profile` | Exclusiva de **Mi Casa · Madrid**, independiente y vacía al inicio. |
| **Conversación de Mutxamel** | `/households/casa_principal/conversations/default` | Historial persistente del chat en Mutxamel (máx. 40 mensajes). |
| **Conversación de Madrid** | `/households/home_madrid/conversations/default` | Historial persistente del chat en Madrid (máx. 40 mensajes). |

### Reglas estrictas de aislamiento
- El *system prompt* siempre recibe el nombre, ciudad y dirección del **hogar activo** (`Mi Casa · Mutxamel` o `Mi Casa · Madrid`).
- El inventario, lista de compra, plan semanal, historial de comidas y memoria enviados a `/api/ai/assistant` corresponden **exclusivamente** al hogar activo.
- Al iniciar cualquier pregunta o acción pendiente, el cliente captura `originHousehold` y valida en servidor que el `operationId` pertenece tanto al `userEmail` como al `householdId` de origen. Si el usuario cambia de casa antes de recibir respuesta, nunca se contamina la otra casa.

---

## 3. Catálogo de herramientas y niveles de seguridad

Tomatito opera con 20 herramientas (`lib/tomatito-tools.ts`) clasificadas en 3 niveles:

- **Nivel 1 — Lectura y análisis automático (sin confirmación)**:
  - `get_inventory`, `get_expiring_products`, `get_low_stock_products`, `get_shopping_list`, `get_weekly_plan`, `get_meal_history`, `get_user_preferences`, `get_home_summary`, `propose_recipes_from_inventory`.
- **Nivel 2 — Cambios directos en datos del hogar (requieren confirmación explícita del usuario)**:
  - `add_inventory_product`, `update_inventory_quantity`, `add_shopping_item`, `update_shopping_item`, `generate_meal_plan`, `replace_meal`, `mark_meal_as_cooked`, `update_household_memory`.
- **Nivel 3 — Operaciones destructivas o masivas (requieren confirmación explícita reforzada)**:
  - `remove_inventory_product`, `complete_purchase`, `transfer_purchase_to_inventory`.

Todas las acciones de Nivel 2 y 3 generan una `PendingOperation` efímera en servidor vinculada a `(operationId, userEmail, householdId)` con TTL de 10 minutos, que solo se ejecuta tras pulsar el botón de confirmación en la interfaz (`/api/ai/tomatito/execute`).

---

## 4. Capacidades de visión y módulos IA adicionales

- **Escaneo de productos (`/api/ai/vision-products`)**: analiza fotos de nevera/despensa, propone altas revisables antes de guardar en el hogar activo.
- **Escaneo de tickets (`/api/ai/vision-ticket`)**: extrae tienda, fecha, importe, IVA y líneas de compra, enlazando contra el inventario del hogar activo y guardando foto comprimida opcional en `receiptPhotos`.
- **¿Qué puedo cocinar? (`/api/ai/what-to-cook`)**: analiza varias fotos simultáneas + inventario del hogar activo y sugiere recetas con posibilidad de pasar el contexto a Tomatito (`TomatitoHandoffContext`).
- **Planificador semanal (`/api/ai/weekly-plan`, `/api/ai/replace-meal`, `/api/ai/recipes`)**: genera y sustituye menús priorizando productos próximos a caducar y respetando alergias y días sin repetir plato del hogar activo.
