import crypto from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import type {
  ContentBlock,
  Message,
  MessageParam,
  TextBlock,
  TextBlockParam,
  Tool,
} from '@anthropic-ai/sdk/resources/messages/messages';

export type ClaudeModelTier = 'standard' | 'vision' | 'advanced';
export type ClaudeEffortLevel = 'low' | 'medium' | 'high';

const DEFAULT_SONNET_MODEL = 'claude-sonnet-4-6';
const DEFAULT_OPUS_MODEL = 'claude-opus-4-6';

let cachedClient: Anthropic | null = null;
let cachedApiKey: string | null = null;

/**
 * Resolves the configured Claude model cleanly via environment variables so
 * models can be upgraded without changing any business logic.
 */
export function resolveClaudeModel(tier: ClaudeModelTier = 'standard'): string {
  const standard = process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_SONNET_MODEL;
  if (tier === 'vision') {
    return process.env.ANTHROPIC_VISION_MODEL?.trim() || standard;
  }
  if (tier === 'advanced') {
    return process.env.ANTHROPIC_MODEL_ADVANCED?.trim() || DEFAULT_OPUS_MODEL || standard;
  }
  return standard;
}

export function isAnthropicConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return Boolean(key && key !== 'MY_ANTHROPIC_API_KEY');
}

export function getAnthropicClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_ANTHROPIC_API_KEY') {
    throw new Error(
      'Falta configurar ANTHROPIC_API_KEY en los secretos del servidor para conectar con Tomatito (Claude).'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new Anthropic({
      apiKey,
      maxRetries: 0, // We control retries explicitly with backoff and rate-limit guards
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

// ---------------------------------------------------------------------------
// Sliding-window rate limiting + duplicate in-flight request protection
// ---------------------------------------------------------------------------
interface UserRateBucket {
  minuteTimestamps: number[];
  hourTimestamps: number[];
}

const USER_RATE_BUCKETS = new Map<string, UserRateBucket>();
const IN_FLIGHT_REQUESTS = new Map<string, number>();

const MAX_REQUESTS_PER_MINUTE = 24;
const MAX_REQUESTS_PER_HOUR = 240;
const IN_FLIGHT_TTL_MS = 20_000;

export function checkAnthropicRateLimit(userScope: string): {
  allowed: boolean;
  retryAfterSeconds?: number;
} {
  const now = Date.now();
  const oneMinuteAgo = now - 60_000;
  const oneHourAgo = now - 3_600_000;

  const bucket = USER_RATE_BUCKETS.get(userScope) || {
    minuteTimestamps: [],
    hourTimestamps: [],
  };

  bucket.minuteTimestamps = bucket.minuteTimestamps.filter((t) => t > oneMinuteAgo);
  bucket.hourTimestamps = bucket.hourTimestamps.filter((t) => t > oneHourAgo);

  if (bucket.minuteTimestamps.length >= MAX_REQUESTS_PER_MINUTE) {
    const oldest = bucket.minuteTimestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    USER_RATE_BUCKETS.set(userScope, bucket);
    return { allowed: false, retryAfterSeconds };
  }

  if (bucket.hourTimestamps.length >= MAX_REQUESTS_PER_HOUR) {
    const oldest = bucket.hourTimestamps[0];
    const retryAfterSeconds = Math.max(5, Math.ceil((oldest + 3_600_000 - now) / 1000));
    USER_RATE_BUCKETS.set(userScope, bucket);
    return { allowed: false, retryAfterSeconds };
  }

  bucket.minuteTimestamps.push(now);
  bucket.hourTimestamps.push(now);
  USER_RATE_BUCKETS.set(userScope, bucket);
  return { allowed: true };
}

export function acquireDuplicateCallGuard(signatureKey: string): boolean {
  const now = Date.now();
  const existing = IN_FLIGHT_REQUESTS.get(signatureKey);
  if (existing && now - existing < IN_FLIGHT_TTL_MS) {
    return false;
  }
  IN_FLIGHT_REQUESTS.set(signatureKey, now);
  return true;
}

export function releaseDuplicateCallGuard(signatureKey: string): void {
  IN_FLIGHT_REQUESTS.delete(signatureKey);
}

// ---------------------------------------------------------------------------
// Token & estimated cost usage ledger (server-side observability)
// ---------------------------------------------------------------------------
export interface UsageLedgerEntry {
  timestamp: string;
  route: string;
  userScope: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
}

const USAGE_LEDGER: UsageLedgerEntry[] = [];
const MAX_LEDGER_SIZE = 200;

function estimateUsdCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheCreate: number,
  cacheRead: number
): number {
  const isOpus = model.toLowerCase().includes('opus');
  const isHaiku = model.toLowerCase().includes('haiku');
  // Indicative per-million token USD pricing (standard Sonnet default, Opus higher, Haiku lower)
  const inPerM = isOpus ? 15 : isHaiku ? 1 : 3;
  const outPerM = isOpus ? 75 : isHaiku ? 5 : 15;
  const cacheWritePerM = inPerM * 1.25;
  const cacheReadPerM = inPerM * 0.1;

  const cost =
    (inputTokens / 1_000_000) * inPerM +
    (outputTokens / 1_000_000) * outPerM +
    (cacheCreate / 1_000_000) * cacheWritePerM +
    (cacheRead / 1_000_000) * cacheReadPerM;
  return Math.round(cost * 100000) / 100000;
}

export function recordAnthropicUsage(params: {
  route: string;
  userScope: string;
  model: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  };
}): void {
  if (!params.usage) return;
  const inputTokens = params.usage.input_tokens || 0;
  const outputTokens = params.usage.output_tokens || 0;
  const cacheCreationTokens = params.usage.cache_creation_input_tokens || 0;
  const cacheReadTokens = params.usage.cache_read_input_tokens || 0;
  const estimatedCostUsd = estimateUsdCost(
    params.model,
    inputTokens,
    outputTokens,
    cacheCreationTokens,
    cacheReadTokens
  );

  USAGE_LEDGER.push({
    timestamp: new Date().toISOString(),
    route: params.route,
    userScope: params.userScope,
    model: params.model,
    inputTokens,
    outputTokens,
    cacheCreationTokens,
    cacheReadTokens,
    estimatedCostUsd,
  });

  if (USAGE_LEDGER.length > MAX_LEDGER_SIZE) {
    USAGE_LEDGER.splice(0, USAGE_LEDGER.length - MAX_LEDGER_SIZE);
  }

  console.info(
    `[Anthropic Usage] route=${params.route} model=${params.model} in=${inputTokens} out=${outputTokens} cacheW=${cacheCreationTokens} cacheR=${cacheReadTokens} est=$${estimatedCostUsd}`
  );
}

export function getUsageSummaryForUser(userScope: string): {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
} {
  let requests = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let estimatedCostUsd = 0;

  for (const entry of USAGE_LEDGER) {
    if (entry.userScope !== userScope) continue;
    requests++;
    inputTokens += entry.inputTokens;
    outputTokens += entry.outputTokens;
    cacheReadTokens += entry.cacheReadTokens;
    estimatedCostUsd += entry.estimatedCostUsd;
  }

  return {
    requests,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    estimatedCostUsd: Math.round(estimatedCostUsd * 10000) / 10000,
  };
}

// ---------------------------------------------------------------------------
// Controlled Retry with Exponential Backoff
// ---------------------------------------------------------------------------
function isRetryableAnthropicError(error: unknown): boolean {
  if (error instanceof Anthropic.APIError) {
    return error.status === 429 || error.status === 529 || (error.status !== undefined && error.status >= 500);
  }
  if (error instanceof Error && /timeout|network|ECONNRESET|ETIMEDOUT|fetch failed/i.test(error.message)) {
    return true;
  }
  return false;
}

export async function withAnthropicRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isRetryableAnthropicError(error)) {
        throw error;
      }
      const delayMs = Math.min(4000, 650 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Complexity / Tier Detection
// ---------------------------------------------------------------------------
export function detectAssistantTier(question: string): ClaudeModelTier {
  const normalized = question
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const advancedPattern =
    /\b(menu semanal|menu de la semana|menu para [3-7]|plan semanal|organiza toda la semana|optimiza el presupuesto|menu completo|planifica la semana)\b/;

  return advancedPattern.test(normalized) ? 'advanced' : 'standard';
}

// Kept for backward compatibility with existing callers
export function detectAssistantEffort(question: string): 'medium' | 'high' {
  return detectAssistantTier(question) === 'advanced' ? 'high' : 'medium';
}

// ---------------------------------------------------------------------------
// Standard & Structured Claude Message Calls (with Prompt Caching)
// ---------------------------------------------------------------------------
export interface RunClaudeMessageOptions {
  tier?: ClaudeModelTier;
  effort?: ClaudeEffortLevel;
  maxTokens: number;
  systemPrompt: string;
  cachedContext?: string;
  messages: MessageParam[];
  jsonSchema?: Record<string, unknown>;
  route?: string;
  userScope?: string;
}

export async function runClaudeMessage(options: RunClaudeMessageOptions): Promise<string> {
  const client = getAnthropicClient();
  const model = resolveClaudeModel(options.tier ?? 'standard');

  const systemBlocks: TextBlockParam[] = [
    {
      type: 'text',
      text: options.systemPrompt,
      cache_control: { type: 'ephemeral' },
    },
  ];

  if (options.cachedContext && options.cachedContext.trim().length > 0) {
    systemBlocks.push({
      type: 'text',
      text: options.cachedContext,
      cache_control: { type: 'ephemeral' },
    });
  }

  const response = await withAnthropicRetry(async () => {
    const requestPayload: Record<string, unknown> = {
      model,
      max_tokens: options.maxTokens,
      system: systemBlocks,
      messages: options.messages,
    };

    if (options.jsonSchema) {
      requestPayload.output_config = {
        format: {
          type: 'json_schema',
          schema: options.jsonSchema,
        },
      };
    }

    return client.messages.create(
      requestPayload as unknown as Parameters<typeof client.messages.create>[0]
    ) as Promise<Message>;
  });

  recordAnthropicUsage({
    route: options.route || 'claude-message',
    userScope: options.userScope || 'system',
    model,
    usage: response.usage,
  });

  return response.content
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

// Backwards-compatible wrapper so existing routes continue working smoothly
export async function runHaikuMessage(options: {
  effort: 'medium' | 'high';
  maxTokens: number;
  systemPrompt: string;
  cachedContext?: string;
  messages: MessageParam[];
  jsonSchema?: Record<string, unknown>;
  route?: string;
  userScope?: string;
}): Promise<string> {
  return runClaudeMessage({
    tier: options.effort === 'high' ? 'advanced' : 'standard',
    effort: options.effort,
    maxTokens: options.maxTokens,
    systemPrompt: options.systemPrompt,
    cachedContext: options.cachedContext,
    messages: options.messages,
    jsonSchema: options.jsonSchema,
    route: options.route,
    userScope: options.userScope,
  });
}

// ---------------------------------------------------------------------------
// Claude Vision Structured Extraction (Single & Multi-Photo up to 5 images)
// ---------------------------------------------------------------------------
export type AllowedImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export const ALLOWED_VISION_MEDIA_TYPES = new Set<AllowedImageMediaType>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export interface VisionImageInput {
  base64: string;
  mediaType: AllowedImageMediaType;
}

export async function runClaudeMultiVisionJson(options: {
  images: VisionImageInput[];
  systemPrompt: string;
  cachedContext?: string;
  userPrompt: string;
  jsonSchema: Record<string, unknown>;
  maxTokens?: number;
  tier?: ClaudeModelTier;
  route: string;
  userScope: string;
}): Promise<string> {
  const client = getAnthropicClient();
  const model = resolveClaudeModel(options.tier ?? 'vision');

  const systemBlocks: TextBlockParam[] = [
    {
      type: 'text',
      text: options.systemPrompt,
      cache_control: { type: 'ephemeral' },
    },
  ];

  if (options.cachedContext && options.cachedContext.trim().length > 0) {
    systemBlocks.push({
      type: 'text',
      text: options.cachedContext,
      cache_control: { type: 'ephemeral' },
    });
  }

  const imageBlocks = options.images.slice(0, 5).map((img) => ({
    type: 'image' as const,
    source: {
      type: 'base64' as const,
      media_type: img.mediaType,
      data: img.base64,
    },
  }));

  const response = await withAnthropicRetry(async () => {
    const requestPayload = {
      model,
      max_tokens: options.maxTokens ?? 4200,
      system: systemBlocks,
      output_config: {
        format: {
          type: 'json_schema',
          schema: options.jsonSchema,
        },
      },
      messages: [
        {
          role: 'user',
          content: [
            ...imageBlocks,
            {
              type: 'text',
              text: options.userPrompt,
            },
          ],
        },
      ],
    };

    return client.messages.create(
      requestPayload as unknown as Parameters<typeof client.messages.create>[0]
    ) as Promise<Message>;
  });

  recordAnthropicUsage({
    route: options.route,
    userScope: options.userScope,
    model,
    usage: response.usage,
  });

  return response.content
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

export async function runClaudeVisionJson(options: {
  imageBase64: string;
  mediaType: AllowedImageMediaType;
  systemPrompt: string;
  userPrompt: string;
  jsonSchema: Record<string, unknown>;
  maxTokens?: number;
  tier?: ClaudeModelTier;
  route: string;
  userScope: string;
}): Promise<string> {
  return runClaudeMultiVisionJson({
    images: [{ base64: options.imageBase64, mediaType: options.mediaType }],
    systemPrompt: options.systemPrompt,
    userPrompt: options.userPrompt,
    jsonSchema: options.jsonSchema,
    maxTokens: options.maxTokens ?? 3200,
    tier: options.tier ?? 'vision',
    route: options.route,
    userScope: options.userScope,
  });
}

// ---------------------------------------------------------------------------
// Claude Streaming Turn Helper (supports Strict Tool Use + Prompt Caching)
// ---------------------------------------------------------------------------
export async function streamClaudeTurn(options: {
  tier?: ClaudeModelTier;
  maxTokens: number;
  systemPrompt: string;
  cachedContext?: string;
  tools?: Tool[];
  messages: MessageParam[];
  route: string;
  userScope: string;
  onTextDelta: (delta: string) => void;
}): Promise<{
  content: ContentBlock[];
  stopReason: string | null;
  model: string;
}> {
  const client = getAnthropicClient();
  const model = resolveClaudeModel(options.tier ?? 'standard');

  const systemBlocks: TextBlockParam[] = [
    {
      type: 'text',
      text: options.systemPrompt,
      cache_control: { type: 'ephemeral' },
    },
  ];

  if (options.cachedContext && options.cachedContext.trim().length > 0) {
    systemBlocks.push({
      type: 'text',
      text: options.cachedContext,
      cache_control: { type: 'ephemeral' },
    });
  }

  // Add cache_control to the last tool definition so all tool schemas are prompt-cached
  let cachedTools: Tool[] | undefined;
  if (options.tools && options.tools.length > 0) {
    cachedTools = options.tools.map((t, idx) =>
      idx === options.tools!.length - 1
        ? ({ ...t, cache_control: { type: 'ephemeral' } } as Tool)
        : t
    );
  }

  const finalMessage = await withAnthropicRetry(async () => {
    const stream = client.messages.stream({
      model,
      max_tokens: options.maxTokens,
      system: systemBlocks,
      ...(cachedTools ? { tools: cachedTools } : {}),
      messages: options.messages,
    });

    stream.on('text', (delta) => {
      if (delta) {
        options.onTextDelta(delta);
      }
    });

    return stream.finalMessage();
  });

  recordAnthropicUsage({
    route: options.route,
    userScope: options.userScope,
    model,
    usage: finalMessage.usage,
  });

  return {
    content: finalMessage.content,
    stopReason: finalMessage.stop_reason,
    model,
  };
}

// ---------------------------------------------------------------------------
// JSON Parsing, Error Sanitization & Short-TTL Cache
// ---------------------------------------------------------------------------
export function parseStrictJsonResponse<T>(rawText: string, fallback: T): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export function sanitizeAnthropicError(error: unknown, fallbackMessage: string): string {
  if (error instanceof Anthropic.APIError) {
    if (error.status === 401 || error.status === 403) {
      return 'La clave ANTHROPIC_API_KEY del servidor no es válida o no tiene permisos.';
    }
    if (error.status === 404) {
      return 'El modelo configurado en ANTHROPIC_MODEL no está disponible en tu cuenta de Anthropic.';
    }
    if (error.status === 429) {
      return 'Tomatito está recibiendo muchas peticiones seguidas. Espera unos segundos e inténtalo de nuevo.';
    }
    if (error.status === 529 || (error.status && error.status >= 500)) {
      return 'El servicio de Claude está momentáneamente ocupado. Inténtalo de nuevo en unos segundos.';
    }
  }
  return fallbackMessage;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const RESPONSE_CACHE = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 64;

export function buildCacheKey(namespace: string, userScope: string, payload: unknown): string {
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
  return `${namespace}:${userScope}:${hash}`;
}

export function getCachedAiResponse<T>(key: string): T | null {
  const entry = RESPONSE_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    RESPONSE_CACHE.delete(key);
    return null;
  }
  return entry.value as T;
}

export function setCachedAiResponse<T>(key: string, value: T, ttlMs = 10 * 60 * 1000): void {
  if (RESPONSE_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = RESPONSE_CACHE.keys().next().value;
    if (oldestKey) {
      RESPONSE_CACHE.delete(oldestKey);
    }
  }
  RESPONSE_CACHE.set(key, { value, expiresAt: Date.now() + ttlMs });
}
