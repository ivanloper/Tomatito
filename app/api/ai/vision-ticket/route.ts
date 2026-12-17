import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import {
  AllowedImageMediaType,
  checkAnthropicRateLimit,
  isAnthropicConfigured,
  parseStrictJsonResponse,
  runClaudeVisionJson,
  sanitizeAnthropicError,
} from '@/lib/anthropic-server';
import { GEMINI_MODEL, getGeminiClient } from '@/lib/gemini-server';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  ALL_CATEGORIES,
  HOME_CATEGORIES,
  ProductCategory,
  ProductGroup,
  ReceiptTaxLine,
  StorageLocation,
  UNITS,
  UnitType,
  VisionTicketItem,
  VisionTicketResult,
  getTodayISO,
} from '@/lib/types';

const ALLOWED_MEDIA_TYPES = new Set<AllowedImageMediaType>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_BASE64_LENGTH = 6_500_000;

const HOME_CATEGORY_SET = new Set<string>(HOME_CATEGORIES);
const VALID_CATEGORIES = new Set<string>(ALL_CATEGORIES);
const VALID_UNITS = new Set<string>(UNITS);
const VALID_LOCATIONS = new Set<string>(['nevera', 'congelador', 'despensa', 'armario', 'otro']);

const VISION_TICKET_SYSTEM_PROMPT = `Eres Tomatito, lector inteligente de tickets de supermercado en España (Mercadona, Carrefour, Lidl, Aldi, Dia, Alcampo, Eroski, Ahorramas, Consum, comercios locales, etc.).

REGLAS ESTRICTAS:
1. Extrae SOLO lo que aparece realmente impreso en el ticket, SIN inventar nunca ningún dato que no sea legible:
   - "storeName": nombre del supermercado o comercio (ej. "Mercadona", "Lidl", "Carrefour"). Si no se lee, "".
   - "storeAddress": dirección completa de la tienda (calle, número, CP, ciudad) si aparece. Si no, "".
   - "purchaseDate": fecha en formato YYYY-MM-DD si es legible; si no, "".
   - "purchaseTime": hora en formato HH:MM (24h) si es legible; si no, "".
   - "registerNumber": número o código de Caja (ej. "04", "Caja 2") si aparece; si no, "".
   - "cashierName": nombre o código del vendedor/cajero/operador (ej. "María", "OP: 1234 Laura") si aparece; si no, "".
   - "terminalId": identificador de Terminal / TPV / OP si aparece; si no, "".
   - "website": página web impresa en el ticket (ej. "www.mercadona.es") si aparece; si no, "".
   - "qrCodeText": texto, enlace o código identificador asociado al código QR o factura electrónica si es legible (por ejemplo texto bajo el QR o código de verificación); si hay un QR visible sin texto legible debajo, pon "QR presente en el ticket"; si no hay QR, "".
   - "invoiceNumber": número de factura simplificada / número de ticket si aparece; si no, "".
   - "paymentMethod": forma de pago (ej. "Tarjeta", "Efectivo", "Visa Contactless") si aparece; si no, "".
   - "totalAmount": importe total pagado (número o null).
   - "taxBreakdown": lista con el desglose fiscal de IVA impreso en el ticket. Cada elemento tiene:
     * "ratePercent": porcentaje de IVA (ej. 4, 10, 21, 0) o null.
     * "baseAmount": base imponible para ese tipo de IVA o null.
     * "vatAmount": cuota de IVA para ese tipo o null.
     Si no hay tabla de IVA legible, devuelve [].
2. En "items", extrae solo líneas de productos comprados (ignora líneas de IVA, subtotal, cambio, tarjeta, descuentos sueltos):
   - "rawLabel": texto abreviado tal cual aparece en el ticket.
   - "matchedName": nombre limpio y comprensible en español de España (ej. "LECHE ENT HACEND" -> "Leche entera").
   - Si coincide claramente con algún producto del catálogo/inventario existente que se te pasa, indica su "matchedInventoryId"; si no coincide, pon "".
   - "quantity": cantidad real si aparece en el ticket (por defecto 1 si es una unidad clara).
   - "unitPrice" y "lineTotal": números exactos SOLO si son legibles, si no null.
   - Si una línea es borrosa, abreviada de forma ambigua o dudosa, marca "needsReview": true y "confidence": "baja".
3. NUNCA inventes precios, IVA, cajeros ni productos que no estén en el ticket.
4. Devuelve exclusivamente JSON válido según el esquema.`;

const VISION_TICKET_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    storeName: { type: 'string' },
    storeAddress: { type: 'string' },
    purchaseDate: { type: 'string' },
    purchaseTime: { type: 'string' },
    registerNumber: { type: 'string' },
    cashierName: { type: 'string' },
    terminalId: { type: 'string' },
    website: { type: 'string' },
    qrCodeText: { type: 'string' },
    invoiceNumber: { type: 'string' },
    paymentMethod: { type: 'string' },
    totalAmount: { type: ['number', 'null'] },
    taxBreakdown: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ratePercent: { type: ['number', 'null'] },
          baseAmount: { type: ['number', 'null'] },
          vatAmount: { type: ['number', 'null'] },
        },
        required: ['ratePercent', 'baseAmount', 'vatAmount'],
      },
    },
    currency: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          rawLabel: { type: 'string' },
          matchedName: { type: 'string' },
          matchedInventoryId: { type: 'string' },
          category: { type: 'string', enum: [...ALL_CATEGORIES] },
          quantity: { type: 'number' },
          unit: { type: 'string', enum: [...UNITS] },
          location: {
            type: 'string',
            enum: ['nevera', 'congelador', 'despensa', 'armario', 'otro'],
          },
          unitPrice: { type: ['number', 'null'] },
          lineTotal: { type: ['number', 'null'] },
          confidence: { type: 'string', enum: ['alta', 'media', 'baja'] },
          needsReview: { type: 'boolean' },
        },
        required: [
          'rawLabel',
          'matchedName',
          'matchedInventoryId',
          'category',
          'quantity',
          'unit',
          'location',
          'unitPrice',
          'lineTotal',
          'confidence',
          'needsReview',
        ],
      },
    },
  },
  required: [
    'storeName',
    'storeAddress',
    'purchaseDate',
    'purchaseTime',
    'registerNumber',
    'cashierName',
    'terminalId',
    'website',
    'qrCodeText',
    'invoiceNumber',
    'paymentMethod',
    'totalAmount',
    'taxBreakdown',
    'currency',
    'items',
  ],
};

interface KnownProductRef {
  id: string;
  name: string;
  category: string;
}

function parseOptionalAmount(val: unknown, maxVal = 100000): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > maxVal) return null;
  return Math.round(n * 100) / 100;
}

function sanitizeTicketItem(
  raw: Record<string, unknown>,
  index: number,
  knownMap: Map<string, KnownProductRef>
): VisionTicketItem | null {
  const rawLabel = typeof raw.rawLabel === 'string' ? raw.rawLabel.trim().slice(0, 120) : '';
  const matchedName = typeof raw.matchedName === 'string' ? raw.matchedName.trim().slice(0, 100) : rawLabel;
  if (!matchedName) return null;

  const givenInvId = typeof raw.matchedInventoryId === 'string' ? raw.matchedInventoryId.trim() : '';
  const matchedInventoryId = givenInvId && knownMap.has(givenInvId) ? givenInvId : '';

  const category: ProductCategory =
    typeof raw.category === 'string' && VALID_CATEGORIES.has(raw.category)
      ? (raw.category as ProductCategory)
      : 'Otros alimentos';
  const group: ProductGroup = HOME_CATEGORY_SET.has(category) ? 'hogar' : 'alimentacion';

  const unit: UnitType =
    typeof raw.unit === 'string' && VALID_UNITS.has(raw.unit)
      ? (raw.unit as UnitType)
      : 'unidades';

  const location: StorageLocation =
    typeof raw.location === 'string' && VALID_LOCATIONS.has(raw.location)
      ? (raw.location as StorageLocation)
      : group === 'hogar'
        ? 'armario'
        : 'despensa';

  const parsedQty = Number(raw.quantity);
  const quantity =
    Number.isFinite(parsedQty) && parsedQty > 0
      ? Math.min(10000, Math.round(parsedQty * 100) / 100)
      : 1;

  const confidence: 'alta' | 'media' | 'baja' =
    raw.confidence === 'alta' || raw.confidence === 'media' || raw.confidence === 'baja'
      ? raw.confidence
      : 'media';

  const needsReview = Boolean(raw.needsReview) || confidence === 'baja';

  return {
    id: `tkt_${Date.now().toString(36)}_${index}`,
    rawLabel: rawLabel || matchedName,
    matchedName,
    matchedInventoryId,
    category,
    group,
    quantity,
    unit,
    location,
    unitPrice: parseOptionalAmount(raw.unitPrice, 10000),
    lineTotal: parseOptionalAmount(raw.lineTotal, 10000),
    confidence,
    needsReview,
    selected: !needsReview,
  };
}

function sanitizeTaxLines(raw: unknown): ReceiptTaxLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 10)
    .map((entry) => {
      const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      return {
        ratePercent: parseOptionalAmount(obj.ratePercent, 100),
        baseAmount: parseOptionalAmount(obj.baseAmount, 100000),
        vatAmount: parseOptionalAmount(obj.vatAmount, 100000),
      };
    })
    .filter(
      (line) =>
        line.ratePercent !== null || line.baseAmount !== null || line.vatAmount !== null
    );
}

function cleanStr(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  const rateLimit = checkAnthropicRateLimit(authResult.user.email);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: `Has enviado muchas consultas seguidas. Espera ${rateLimit.retryAfterSeconds ?? 15} segundos e inténtalo de nuevo.`,
      },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
    if (!hhAuth.ok) {
      return hhAuth.response;
    }
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mediaType = typeof body.mediaType === 'string' ? body.mediaType.trim() : 'image/jpeg';
    const knownProducts: KnownProductRef[] = Array.isArray(body.knownProducts)
      ? body.knownProducts
          .slice(0, 120)
          .map((p: Record<string, unknown>) => ({
            id: typeof p.id === 'string' ? p.id.slice(0, 128) : '',
            name: typeof p.name === 'string' ? p.name.slice(0, 100) : '',
            category: typeof p.category === 'string' ? p.category.slice(0, 50) : '',
          }))
          .filter((p: KnownProductRef) => p.id && p.name)
      : [];

    if (!imageBase64 || imageBase64.length < 100) {
      return NextResponse.json(
        { error: 'No se ha recibido ninguna imagen válida del ticket.' },
        { status: 400 }
      );
    }

    if (imageBase64.length > MAX_BASE64_LENGTH) {
      return NextResponse.json(
        { error: 'La fotografía del ticket es demasiado grande. Intenta hacer una captura más ligera.' },
        { status: 413 }
      );
    }

    if (!ALLOWED_MEDIA_TYPES.has(mediaType as AllowedImageMediaType)) {
      return NextResponse.json(
        { error: 'Formato de imagen no compatible. Usa JPG, PNG o WebP.' },
        { status: 400 }
      );
    }

    const catalogLines =
      knownProducts.length > 0
        ? knownProducts.map((p) => `${p.id}|${p.name}|${p.category}`).join('\n')
        : 'Sin catálogo previo en casa';

    const userPrompt = [
      'Lee este ticket de compra completo y extrae establecimiento, dirección, fecha, hora, caja, vendedor, terminal, página web, código QR, nº de factura/ticket, forma de pago, desglose de IVA (Base, %IVA, IVA), total y productos.',
      'Catálogo actual del hogar (id|nombre|categoría) para relacionar productos conocidos:',
      catalogLines,
    ].join('\n');

    const fallbackPayload = {
      storeName: '',
      storeAddress: '',
      purchaseDate: '',
      purchaseTime: '',
      registerNumber: '',
      cashierName: '',
      terminalId: '',
      website: '',
      qrCodeText: '',
      invoiceNumber: '',
      paymentMethod: '',
      totalAmount: null,
      taxBreakdown: [] as ReceiptTaxLine[],
      currency: 'EUR',
      items: [] as Record<string, unknown>[],
    };

    let rawJson = JSON.stringify(fallbackPayload);

    if (isAnthropicConfigured()) {
      rawJson = await runClaudeVisionJson({
        imageBase64,
        mediaType: mediaType as AllowedImageMediaType,
        systemPrompt: VISION_TICKET_SYSTEM_PROMPT,
        userPrompt,
        jsonSchema: VISION_TICKET_SCHEMA,
        maxTokens: 4200,
        tier: 'standard',
        route: '/api/ai/vision-ticket',
        userScope: authResult.user.email,
      });
    } else {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: mediaType,
                  data: imageBase64,
                },
              },
              {
                text: `${VISION_TICKET_SYSTEM_PROMPT}\n\n${userPrompt}\n\nDevuelve JSON con storeName, storeAddress, purchaseDate, purchaseTime, registerNumber, cashierName, terminalId, website, qrCodeText, invoiceNumber, paymentMethod, totalAmount, taxBreakdown, currency, items.`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
        },
      });
      rawJson = response.text ?? rawJson;
    }

    const parsed = parseStrictJsonResponse<Record<string, unknown>>(rawJson, fallbackPayload);

    const knownMap = new Map(knownProducts.map((p) => [p.id, p]));
    const items = Array.isArray(parsed.items)
      ? parsed.items
          .slice(0, 60)
          .map((item, idx) =>
            sanitizeTicketItem((item || {}) as Record<string, unknown>, idx, knownMap)
          )
          .filter((item): item is VisionTicketItem => item !== null)
      : [];

    const rawDate = cleanStr(parsed.purchaseDate, 10);
    const purchaseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getTodayISO();

    const rawTime = cleanStr(parsed.purchaseTime, 10);
    const timeMatch = rawTime.match(/^\d{1,2}:\d{2}(:\d{2})?$/);
    const purchaseTime = timeMatch ? rawTime.slice(0, 5) : '';

    const result: VisionTicketResult = {
      storeName: cleanStr(parsed.storeName, 100),
      storeAddress: cleanStr(parsed.storeAddress, 220),
      purchaseDate,
      purchaseTime,
      registerNumber: cleanStr(parsed.registerNumber, 40),
      cashierName: cleanStr(parsed.cashierName, 80),
      terminalId: cleanStr(parsed.terminalId, 60),
      website: cleanStr(parsed.website, 200),
      qrCodeText: cleanStr(parsed.qrCodeText, 500),
      invoiceNumber: cleanStr(parsed.invoiceNumber, 80),
      paymentMethod: cleanStr(parsed.paymentMethod, 60),
      totalAmount: parseOptionalAmount(parsed.totalAmount, 100000),
      taxBreakdown: sanitizeTaxLines(parsed.taxBreakdown),
      currency: cleanStr(parsed.currency, 6) || 'EUR',
      items,
    };

    return NextResponse.json(result);
  } catch (error) {
    console.error('Error en /api/ai/vision-ticket:', error);
    return NextResponse.json(
      {
        error: sanitizeAnthropicError(
          error,
          'No se pudo leer el ticket en este momento. Comprueba que la foto esté bien enfocada y con buena luz.'
        ),
      },
      { status: 500 }
    );
  }
}
