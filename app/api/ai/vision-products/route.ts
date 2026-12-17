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
  ExpiryType,
  HOME_CATEGORIES,
  ProductCategory,
  ProductGroup,
  StorageLocation,
  UNITS,
  UnitType,
  VisionDetectedProduct,
} from '@/lib/types';

const ALLOWED_MEDIA_TYPES = new Set<AllowedImageMediaType>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_BASE64_LENGTH = 6_500_000; // ~4.8MB binary image

const HOME_CATEGORY_SET = new Set<string>(HOME_CATEGORIES);
const VALID_CATEGORIES = new Set<string>(ALL_CATEGORIES);
const VALID_UNITS = new Set<string>(UNITS);
const VALID_LOCATIONS = new Set<string>(['nevera', 'congelador', 'despensa', 'armario', 'otro']);

const VISION_PRODUCTS_SYSTEM_PROMPT = `Eres Tomatito, ayudante de cocina y hogar en España especializado en identificar productos a partir de fotografías (nevera, despensa, encimera, etiquetas o alimentos sueltos).

REGLAS ESTRICTAS DE HONESTIDAD Y PRECISIÓN:
1. NUNCA inventes productos que no se vean con claridad en la imagen.
2. NUNCA inventes fechas de caducidad: pon "expiryDate": "" y "expirySource": "desconocido" salvo que la fecha sea REALMENTE legible en el envase o etiqueta. Si es legible, devuélvela en formato YYYY-MM-DD y "expirySource": "leido".
3. NUNCA inventes cantidades si no se ven:
   - Si aparece escrita en el envase o se cuenta con exactitud (ej. 2 botellas, 6 huevos), usa "quantitySource": "leido" y el número exacto.
   - Si solo puedes estimar razonablemente lo visible (ej. ~4 tomates), usa "quantitySource": "estimado".
   - Si no puedes saber cuánto hay (ej. tarro opaco o producto tapado), usa "quantity": null y "quantitySource": "desconocido".
4. Incluye "brand" solo si la marca es legible; en caso contrario devuelve "".
5. Usa siempre español de España claro y nombres cotidianos (ej. "Leche entera", "Tomates", "Yogures naturales").
6. Indica "confidence": "alta", "media" o "baja" con total honestidad.
7. Devuelve exclusivamente JSON válido según el esquema.`;

const VISION_PRODUCTS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sceneSummary: { type: 'string' },
    products: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          category: { type: 'string', enum: [...ALL_CATEGORIES] },
          quantity: { type: ['number', 'null'] },
          quantitySource: { type: 'string', enum: ['leido', 'estimado', 'desconocido'] },
          unit: { type: 'string', enum: [...UNITS] },
          location: {
            type: 'string',
            enum: ['nevera', 'congelador', 'despensa', 'armario', 'otro'],
          },
          brand: { type: 'string' },
          expiryDate: { type: 'string' },
          expiryType: {
            type: 'string',
            enum: ['ninguna', 'caducidad', 'consumo_preferente'],
          },
          expirySource: { type: 'string', enum: ['leido', 'desconocido'] },
          confidence: { type: 'string', enum: ['alta', 'media', 'baja'] },
          notes: { type: 'string' },
        },
        required: [
          'name',
          'category',
          'quantity',
          'quantitySource',
          'unit',
          'location',
          'brand',
          'expiryDate',
          'expiryType',
          'expirySource',
          'confidence',
          'notes',
        ],
      },
    },
  },
  required: ['sceneSummary', 'products'],
};

function sanitizeProduct(raw: Record<string, unknown>, index: number): VisionDetectedProduct | null {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : '';
  if (!name) return null;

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
        : 'nevera';

  const rawQty = raw.quantity;
  const parsedQty =
    rawQty === null || rawQty === undefined || rawQty === ''
      ? null
      : Number.isFinite(Number(rawQty)) && Number(rawQty) > 0
        ? Math.min(10000, Math.round(Number(rawQty) * 100) / 100)
        : null;

  const quantitySource: 'leido' | 'estimado' | 'desconocido' =
    parsedQty === null
      ? 'desconocido'
      : raw.quantitySource === 'leido' || raw.quantitySource === 'estimado'
        ? raw.quantitySource
        : 'estimado';

  const rawExpiry = typeof raw.expiryDate === 'string' ? raw.expiryDate.trim().slice(0, 10) : '';
  const validExpiry = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) ? rawExpiry : '';
  const expirySource: 'leido' | 'desconocido' =
    validExpiry && raw.expirySource === 'leido' ? 'leido' : 'desconocido';
  const expiryType: ExpiryType =
    validExpiry && (raw.expiryType === 'caducidad' || raw.expiryType === 'consumo_preferente')
      ? raw.expiryType
      : validExpiry
        ? 'consumo_preferente'
        : 'ninguna';

  const confidence: 'alta' | 'media' | 'baja' =
    raw.confidence === 'alta' || raw.confidence === 'media' || raw.confidence === 'baja'
      ? raw.confidence
      : 'media';

  const brand = typeof raw.brand === 'string' ? raw.brand.trim().slice(0, 60) : '';
  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 180) : '';

  return {
    id: `vis_${Date.now().toString(36)}_${index}`,
    name,
    category,
    group,
    quantity: parsedQty,
    quantitySource,
    unit,
    location,
    brand,
    expiryDate: validExpiry,
    expiryType,
    expirySource,
    confidence,
    notes,
    selected: confidence !== 'baja',
  };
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
    const contextHint = typeof body.contextHint === 'string' ? body.contextHint.trim().slice(0, 120) : '';

    if (!imageBase64 || imageBase64.length < 100) {
      return NextResponse.json(
        { error: 'No se ha recibido ninguna imagen válida para analizar.' },
        { status: 400 }
      );
    }

    if (imageBase64.length > MAX_BASE64_LENGTH) {
      return NextResponse.json(
        { error: 'La fotografía es demasiado grande. Prueba con una foto más ligera.' },
        { status: 413 }
      );
    }

    if (!ALLOWED_MEDIA_TYPES.has(mediaType as AllowedImageMediaType)) {
      return NextResponse.json(
        { error: 'Formato de imagen no compatible. Usa JPG, PNG o WebP.' },
        { status: 400 }
      );
    }

    const userPrompt = [
      'Analiza esta fotografía e identifica todos los alimentos y productos del hogar claramente visibles.',
      contextHint ? `Contexto indicado por el usuario: ${contextHint}` : '',
      'Recuerda: distingue estrictamente entre datos leídos, estimados y desconocidos; nunca inventes fechas de caducidad ni cantidades.',
    ]
      .filter(Boolean)
      .join('\n');

    let rawJson = '{"sceneSummary":"","products":[]}';

    if (isAnthropicConfigured()) {
      rawJson = await runClaudeVisionJson({
        imageBase64,
        mediaType: mediaType as AllowedImageMediaType,
        systemPrompt: VISION_PRODUCTS_SYSTEM_PROMPT,
        userPrompt,
        jsonSchema: VISION_PRODUCTS_SCHEMA,
        maxTokens: 3200,
        tier: 'standard',
        route: '/api/ai/vision-products',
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
                text: `${VISION_PRODUCTS_SYSTEM_PROMPT}\n\n${userPrompt}\n\nDevuelve un JSON con {"sceneSummary": "...", "products": [...]} siguiendo los campos: name, category, quantity, quantitySource, unit, location, brand, expiryDate, expiryType, expirySource, confidence, notes.`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
        },
      });
      rawJson = response.text ?? '{"sceneSummary":"","products":[]}';
    }

    const parsed = parseStrictJsonResponse<{
      sceneSummary?: string;
      products?: Record<string, unknown>[];
    }>(rawJson, { sceneSummary: '', products: [] });

    const products = Array.isArray(parsed.products)
      ? parsed.products
          .slice(0, 35)
          .map((item, idx) => sanitizeProduct(item, idx))
          .filter((item): item is VisionDetectedProduct => item !== null)
      : [];

    return NextResponse.json({
      sceneSummary:
        typeof parsed.sceneSummary === 'string' ? parsed.sceneSummary.trim().slice(0, 220) : '',
      products,
    });
  } catch (error) {
    console.error('Error en /api/ai/vision-products:', error);
    return NextResponse.json(
      {
        error: sanitizeAnthropicError(
          error,
          'No se pudo analizar la fotografía en este momento. Prueba con una imagen más nítida.'
        ),
      },
      { status: 500 }
    );
  }
}
