import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as webpush from 'web-push';
import type { PushSubscription } from 'web-push';
import { SHARED_HOUSEHOLD_ID, canUserAccessHousehold } from './token-verifier';

export interface PushSubscriptionInput {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface TrackedExpiryItem {
  id: string;
  name: string;
  expiryDate: string; // YYYY-MM-DD
  expiryType: 'caducidad' | 'consumo_preferente';
}

export interface StoredPushDevice {
  deviceId: string;
  uid: string;
  email: string;
  deviceLabel: string;
  subscription: PushSubscription;
  leadDays: number;
  enabled: boolean;
  lastNotifiedSignature: string;
  lastNotifiedAt: string | null;
  updatedAt: string;
}

export interface PublicPushDeviceSummary {
  deviceId: string;
  deviceLabel: string;
  email: string;
  leadDays: number;
  enabled: boolean;
  updatedAt: string;
}

interface HouseholdTrackedBucket {
  householdId: string;
  householdName: string;
  items: TrackedExpiryItem[];
  updatedAt: string;
}

interface PushStoreState {
  devices: Record<string, StoredPushDevice>;
  trackedItems: TrackedExpiryItem[];
  trackedByHousehold: Record<string, HouseholdTrackedBucket>;
  inventoryUpdatedAt: string | null;
}

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.apple.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.samsungosp.com',
  'push.samsung.com',
];

const STORE_DIR = path.resolve(os.tmpdir(), 'mi-casa-webpush');
const STORE_FILE = path.resolve(STORE_DIR, 'subscriptions.json');

declare global {
  var __miCasaPushStore: PushStoreState | undefined;
  var __miCasaPushSchedulerStarted: boolean | undefined;
}

function getEnvTrimmed(name: string): string {
  return (process.env[name] || '').trim();
}

export function getVapidConfig(): {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
  cronConfigured: boolean;
} {
  const publicKey = getEnvTrimmed('VAPID_PUBLIC_KEY') || getEnvTrimmed('NEXT_PUBLIC_VAPID_PUBLIC_KEY');
  const privateKey = getEnvTrimmed('VAPID_PRIVATE_KEY');
  const subject = getEnvTrimmed('VAPID_SUBJECT') || 'mailto:ivanlopezh92@gmail.com';
  const cronSecret = getEnvTrimmed('PUSH_CRON_SECRET');

  const validSubject = subject.startsWith('mailto:') || subject.startsWith('https://')
    ? subject
    : `mailto:${subject}`;

  const configured = publicKey.length >= 40 && privateKey.length >= 20;

  return {
    configured,
    publicKey: configured ? publicKey : null,
    privateKey: configured ? privateKey : null,
    subject: validSubject,
    cronConfigured: cronSecret.length >= 16,
  };
}

let vapidInitializedKey = '';

function ensureWebPushConfigured(): boolean {
  const cfg = getVapidConfig();
  if (!cfg.configured || !cfg.publicKey || !cfg.privateKey) {
    return false;
  }
  const cacheKey = `${cfg.subject}:${cfg.publicKey}`;
  if (vapidInitializedKey !== cacheKey) {
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidInitializedKey = cacheKey;
  }
  return true;
}

export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (typeof endpoint !== 'string' || endpoint.length < 12 || endpoint.length > 1024) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase();
  // Reject IP literals and localhost/internal hosts
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    return false;
  }

  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

export function validatePushSubscription(input: unknown): PushSubscription | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Partial<PushSubscriptionInput>;

  if (typeof obj.endpoint !== 'string' || !isAllowedPushEndpoint(obj.endpoint)) {
    return null;
  }
  if (!obj.keys || typeof obj.keys !== 'object') return null;

  const p256dh = typeof obj.keys.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const auth = typeof obj.keys.auth === 'string' ? obj.keys.auth.trim() : '';

  const base64UrlRegex = /^[A-Za-z0-9\-_=+/.]+$/;
  if (p256dh.length < 20 || p256dh.length > 256 || !base64UrlRegex.test(p256dh)) {
    return null;
  }
  if (auth.length < 10 || auth.length > 128 || !base64UrlRegex.test(auth)) {
    return null;
  }

  return {
    endpoint: obj.endpoint,
    keys: {
      p256dh,
      auth,
    },
  };
}

export function computeDeviceId(endpoint: string): string {
  return `dev_${crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24)}`;
}

function loadStoreFromDisk(): PushStoreState {
  try {
    if (!STORE_FILE.startsWith(STORE_DIR + path.sep)) {
      return { devices: {}, trackedItems: [], trackedByHousehold: {}, inventoryUpdatedAt: null };
    }
    if (!fs.existsSync(STORE_FILE)) {
      return { devices: {}, trackedItems: [], trackedByHousehold: {}, inventoryUpdatedAt: null };
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PushStoreState>;
    const legacyItems = Array.isArray(parsed.trackedItems) ? parsed.trackedItems : [];
    const trackedByHousehold =
      parsed.trackedByHousehold && typeof parsed.trackedByHousehold === 'object'
        ? parsed.trackedByHousehold
        : legacyItems.length > 0
          ? {
              [SHARED_HOUSEHOLD_ID]: {
                householdId: SHARED_HOUSEHOLD_ID,
                householdName: 'Mi Casa · Mutxamel',
                items: legacyItems,
                updatedAt: typeof parsed.inventoryUpdatedAt === 'string' ? parsed.inventoryUpdatedAt : new Date().toISOString(),
              },
            }
          : {};
    return {
      devices: parsed.devices && typeof parsed.devices === 'object' ? parsed.devices : {},
      trackedItems: legacyItems,
      trackedByHousehold,
      inventoryUpdatedAt: typeof parsed.inventoryUpdatedAt === 'string' ? parsed.inventoryUpdatedAt : null,
    };
  } catch {
    return { devices: {}, trackedItems: [], trackedByHousehold: {}, inventoryUpdatedAt: null };
  }
}

function saveStoreToDisk(state: PushStoreState): void {
  try {
    if (!STORE_FILE.startsWith(STORE_DIR + path.sep)) return;
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(STORE_FILE, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Ephemeral container filesystem may be read-only; in-memory store continues working
  }
}

function getPushStore(): PushStoreState {
  if (!globalThis.__miCasaPushStore) {
    globalThis.__miCasaPushStore = loadStoreFromDisk();
  }
  ensureBackgroundPushScheduler();
  return globalThis.__miCasaPushStore;
}

export function clampLeadDays(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(14, Math.round(n)));
}

export function sanitizeTrackedItems(raw: unknown): TrackedExpiryItem[] {
  if (!Array.isArray(raw)) return [];
  const isoRegex = /^\d{4}-\d{2}-\d{2}$/;
  const out: TrackedExpiryItem[] = [];
  for (const entry of raw.slice(0, 300)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 128) : '';
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 100) : '';
    const expiryDate = typeof item.expiryDate === 'string' ? item.expiryDate.trim() : '';
    const expiryType =
      item.expiryType === 'consumo_preferente' ? 'consumo_preferente' : 'caducidad';
    if (!id || !name || !isoRegex.test(expiryDate)) continue;
    out.push({ id, name, expiryDate, expiryType });
  }
  return out;
}

export function upsertPushDevice(params: {
  uid: string;
  email: string;
  deviceLabel: string;
  subscription: PushSubscription;
  leadDays: number;
  enabled?: boolean;
}): StoredPushDevice {
  const store = getPushStore();
  const deviceId = computeDeviceId(params.subscription.endpoint);
  const existing = store.devices[deviceId];
  const safeLabel = (params.deviceLabel || 'Móvil PWA').trim().slice(0, 60);

  const record: StoredPushDevice = {
    deviceId,
    uid: params.uid,
    email: params.email,
    deviceLabel: safeLabel || 'Móvil PWA',
    subscription: params.subscription,
    leadDays: clampLeadDays(params.leadDays),
    enabled: params.enabled !== false,
    lastNotifiedSignature: existing?.lastNotifiedSignature || '',
    lastNotifiedAt: existing?.lastNotifiedAt || null,
    updatedAt: new Date().toISOString(),
  };

  store.devices[deviceId] = record;
  saveStoreToDisk(store);
  return record;
}

export function removePushDevice(params: { endpoint?: string; deviceId?: string; uid: string }): boolean {
  const store = getPushStore();
  const targetId = params.endpoint
    ? computeDeviceId(params.endpoint)
    : (params.deviceId || '').trim();

  if (!targetId || !store.devices[targetId]) {
    return false;
  }

  delete store.devices[targetId];
  saveStoreToDisk(store);
  return true;
}

export function listPublicPushDevices(): PublicPushDeviceSummary[] {
  const store = getPushStore();
  return Object.values(store.devices)
    .filter((d) => d.enabled)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((d) => ({
      deviceId: d.deviceId,
      deviceLabel: d.deviceLabel,
      email: d.email,
      leadDays: d.leadDays,
      enabled: d.enabled,
      updatedAt: d.updatedAt,
    }));
}

export function syncTrackedItems(
  items: TrackedExpiryItem[],
  householdId: string = SHARED_HOUSEHOLD_ID,
  householdName?: string
): number {
  const store = getPushStore();
  const safeHouseholdId = householdId.trim() || SHARED_HOUSEHOLD_ID;
  const safeName =
    (householdName || '').trim().slice(0, 80) ||
    (safeHouseholdId === 'home_madrid' ? 'Mi Casa · Madrid' : 'Mi Casa · Mutxamel');
  const nowIso = new Date().toISOString();

  if (!store.trackedByHousehold) {
    store.trackedByHousehold = {};
  }
  store.trackedByHousehold[safeHouseholdId] = {
    householdId: safeHouseholdId,
    householdName: safeName,
    items,
    updatedAt: nowIso,
  };
  if (safeHouseholdId === SHARED_HOUSEHOLD_ID) {
    store.trackedItems = items;
  }
  store.inventoryUpdatedAt = nowIso;
  saveStoreToDisk(store);
  return items.length;
}

function getMadridDateParts(now = new Date()): { isoDate: string; hour: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const hourStr = parts.find((p) => p.type === 'hour')?.value || '09';
  return {
    isoDate: `${year}-${month}-${day}`,
    hour: Number(hourStr) || 9,
  };
}

function daysBetweenISO(fromIso: string, toIso: string): number | null {
  const a = fromIso.split('-').map(Number);
  const b = toIso.split('-').map(Number);
  if (a.length !== 3 || b.length !== 3 || a.some(Number.isNaN) || b.some(Number.isNaN)) {
    return null;
  }
  const fromUtc = Date.UTC(a[0], a[1] - 1, a[2]);
  const toUtc = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((toUtc - fromUtc) / (1000 * 60 * 60 * 24));
}

function formatDaysPhrase(daysLeft: number): string {
  if (daysLeft < 0) return 'caducado';
  if (daysLeft === 0) return 'caduca hoy';
  if (daysLeft === 1) return 'caduca mañana';
  return `en ${daysLeft} días`;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  requireInteraction?: boolean;
}

async function dispatchWebPush(
  device: StoredPushDevice,
  payload: WebPushPayload
): Promise<{ ok: boolean; expired?: boolean; error?: string }> {
  if (!ensureWebPushConfigured()) {
    return { ok: false, error: 'vapid_not_configured' };
  }

  try {
    await webpush.sendNotification(device.subscription, JSON.stringify(payload), {
      TTL: 60 * 60 * 12, // 12 hours
      urgency: 'high',
    });
    return { ok: true };
  } catch (err) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, expired: true, error: `subscription_expired_${statusCode}` };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'push_send_failed',
    };
  }
}

export async function runExpiryPushCheck(options?: {
  force?: boolean;
  targetDeviceId?: string;
}): Promise<{
  vapidConfigured: boolean;
  checkedDevices: number;
  sentCount: number;
  skippedCount: number;
  removedExpiredCount: number;
  expiringCount: number;
}> {
  const store = getPushStore();
  if (!ensureWebPushConfigured()) {
    return {
      vapidConfigured: false,
      checkedDevices: 0,
      sentCount: 0,
      skippedCount: 0,
      removedExpiredCount: 0,
      expiringCount: 0,
    };
  }

  const { isoDate: todayIso } = getMadridDateParts();
  const devices = Object.values(store.devices).filter((d) => {
    if (!d.enabled) return false;
    if (options?.targetDeviceId && d.deviceId !== options.targetDeviceId) return false;
    return true;
  });

  let sentCount = 0;
  let skippedCount = 0;
  let removedExpiredCount = 0;
  let maxExpiringCount = 0;
  let storeDirty = false;

  for (const device of devices) {
    const buckets = Object.values(store.trackedByHousehold || {}).filter((b) =>
      canUserAccessHousehold(device.email, b.householdId)
    );
    const hasMultiBuckets = buckets.length > 1;
    const combinedTracked =
      buckets.length > 0
        ? buckets.flatMap((b) =>
            b.items.map((item) => ({
              ...item,
              householdId: b.householdId,
              householdName: b.householdName,
            }))
          )
        : canUserAccessHousehold(device.email, SHARED_HOUSEHOLD_ID)
          ? store.trackedItems.map((item) => ({
              ...item,
              householdId: SHARED_HOUSEHOLD_ID,
              householdName: 'Mi Casa · Mutxamel',
            }))
          : [];

    const expiring = combinedTracked
      .map((item) => {
        const daysLeft = daysBetweenISO(todayIso, item.expiryDate);
        if (daysLeft === null) return null;
        return { ...item, daysLeft };
      })
      .filter(
        (
          item
        ): item is TrackedExpiryItem & {
          householdId: string;
          householdName: string;
          daysLeft: number;
        } => item !== null && item.daysLeft <= device.leadDays && item.daysLeft >= -2
      )
      .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'es'));

    if (expiring.length > maxExpiringCount) {
      maxExpiringCount = expiring.length;
    }

    if (expiring.length === 0) {
      skippedCount++;
      continue;
    }

    const signature = `${todayIso}::${expiring
      .map((i) => `${i.householdId}:${i.id}:${i.daysLeft}`)
      .join('|')}`;
    if (!options?.force && device.lastNotifiedSignature === signature) {
      skippedCount++;
      continue;
    }

    const title =
      expiring.length === 1
        ? `Caducidad próxima: ${expiring[0].name}`
        : `${expiring.length} productos próximos a caducar`;

    const preview = expiring
      .slice(0, 3)
      .map((i) =>
        hasMultiBuckets
          ? `${i.name} · ${i.householdName} (${formatDaysPhrase(i.daysLeft)})`
          : `${i.name} (${formatDaysPhrase(i.daysLeft)})`
      )
      .join(', ');
    const extra = expiring.length > 3 ? ` y ${expiring.length - 3} más` : '';
    const body = `${preview}${extra}. Toca para revisarlos en Mi casa.`;

    const res = await dispatchWebPush(device, {
      title,
      body,
      url: '/mi-casa?filtro=caducidad',
      tag: `mi-casa-caducidad-${todayIso}`,
      requireInteraction: expiring.some((i) => i.daysLeft <= 1),
    });

    if (res.ok) {
      device.lastNotifiedSignature = signature;
      device.lastNotifiedAt = new Date().toISOString();
      storeDirty = true;
      sentCount++;
    } else if (res.expired) {
      delete store.devices[device.deviceId];
      storeDirty = true;
      removedExpiredCount++;
    } else {
      skippedCount++;
    }
  }

  if (storeDirty) {
    saveStoreToDisk(store);
  }

  return {
    vapidConfigured: true,
    checkedDevices: devices.length,
    sentCount,
    skippedCount,
    removedExpiredCount,
    expiringCount: maxExpiringCount,
  };
}

export async function sendTestPushToUser(params: {
  uid: string;
  endpoint?: string;
  expiringPreview?: Array<{ name: string; daysLeft: number }>;
}): Promise<{
  vapidConfigured: boolean;
  sentCount: number;
  removedExpiredCount: number;
  error?: string;
}> {
  const store = getPushStore();
  if (!ensureWebPushConfigured()) {
    return {
      vapidConfigured: false,
      sentCount: 0,
      removedExpiredCount: 0,
      error: 'vapid_not_configured',
    };
  }

  const targetDeviceId = params.endpoint ? computeDeviceId(params.endpoint) : '';
  let targets = Object.values(store.devices).filter((d) => {
    if (!d.enabled) return false;
    if (targetDeviceId) return d.deviceId === targetDeviceId;
    return d.uid === params.uid;
  });

  if (targets.length === 0 && !targetDeviceId) {
    targets = Object.values(store.devices).filter((d) => d.enabled);
  }

  if (targets.length === 0) {
    return {
      vapidConfigured: true,
      sentCount: 0,
      removedExpiredCount: 0,
      error: 'no_subscribed_devices',
    };
  }

  const previewItems = (params.expiringPreview || []).slice(0, 3);
  const title =
    previewItems.length > 0
      ? previewItems.length === 1
        ? `Caducidad próxima: ${previewItems[0].name}`
        : `${previewItems.length} productos próximos a caducar`
      : 'Mi Casa · Push remoto activo';

  const body =
    previewItems.length > 0
      ? `${previewItems
          .map((i) => `${i.name} (${formatDaysPhrase(i.daysLeft)})`)
          .join(', ')}. Toca para revisarlos en Mi casa.`
      : 'Las notificaciones remotas (VAPID) funcionan correctamente en este dispositivo.';

  let sentCount = 0;
  let removedExpiredCount = 0;
  let lastError: string | undefined;

  for (const device of targets) {
    const res = await dispatchWebPush(device, {
      title,
      body,
      url: previewItems.length > 0 ? '/mi-casa?filtro=caducidad' : '/mi-casa',
      tag: 'mi-casa-push-test',
      requireInteraction: false,
    });
    if (res.ok) {
      sentCount++;
    } else if (res.expired) {
      delete store.devices[device.deviceId];
      removedExpiredCount++;
    } else {
      lastError = res.error;
    }
  }

  if (removedExpiredCount > 0) {
    saveStoreToDisk(store);
  }

  return {
    vapidConfigured: true,
    sentCount,
    removedExpiredCount,
    error: sentCount === 0 ? lastError : undefined,
  };
}

export function verifyCronBearerSecret(authHeader: string | null): boolean {
  const configuredSecret = getEnvTrimmed('PUSH_CRON_SECRET');
  if (configuredSecret.length < 16 || !authHeader) {
    return false;
  }
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const candidate = match?.[1]?.trim() || '';
  if (!candidate) return false;

  const expectedHash = crypto.createHash('sha256').update(configuredSecret).digest();
  const actualHash = crypto.createHash('sha256').update(candidate).digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

export function ensureBackgroundPushScheduler(): void {
  if (globalThis.__miCasaPushSchedulerStarted) return;
  const cfg = getVapidConfig();
  if (!cfg.configured) return;

  globalThis.__miCasaPushSchedulerStarted = true;
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  const timer = setInterval(() => {
    const { hour } = getMadridDateParts();
    // Only send automatic background reminders during daytime hours in Spain (08:00 - 21:59)
    if (hour >= 8 && hour <= 21) {
      void runExpiryPushCheck().catch(() => {});
    }
  }, SIX_HOURS_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}
