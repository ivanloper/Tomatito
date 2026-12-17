'use client';

import { authorizedFetch } from './authorized-fetch';
import { resolveItemExpiry } from './shelf-life';
import { InventoryItem, getDaysUntilExpiry, getTodayISO } from './types';

export interface ExpiryNotificationPrefs {
  enabled: boolean;
  leadDays: number; // Alert when expiry is <= leadDays (default: 3 days)
}

const PREFS_STORAGE_KEY = 'mi_casa_expiry_notif_prefs_v1';
const LAST_NOTIFIED_STORAGE_KEY = 'mi_casa_expiry_notif_last_v1';

export const DEFAULT_EXPIRY_NOTIF_PREFS: ExpiryNotificationPrefs = {
  enabled: false,
  leadDays: 3,
};

export interface ExpiringAlertItem {
  id: string;
  name: string;
  expiryDate: string;
  daysLeft: number;
  expiryEstimated: boolean;
}

export interface NotificationEnvironment {
  supported: boolean;
  pushSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  isStandalone: boolean;
  isIOS: boolean;
  needsInstallForIOS: boolean;
}

export interface RemotePushDeviceSummary {
  deviceId: string;
  deviceLabel: string;
  email: string;
  leadDays: number;
  enabled: boolean;
  updatedAt: string;
}

export interface RemotePushStatus {
  configured: boolean;
  publicKey: string | null;
  cronConfigured: boolean;
  devices: RemotePushDeviceSummary[];
  currentDeviceSubscribed: boolean;
}

export function getNotificationEnvironment(): NotificationEnvironment {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      pushSupported: false,
      permission: 'unsupported',
      isStandalone: false,
      isIOS: false,
      needsInstallForIOS: false,
    };
  }

  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const supported = 'Notification' in window && 'serviceWorker' in navigator;
  const pushSupported = supported && 'PushManager' in window;
  const permission: NotificationPermission | 'unsupported' = supported
    ? Notification.permission
    : 'unsupported';

  return {
    supported,
    pushSupported,
    permission,
    isStandalone,
    isIOS,
    needsInstallForIOS: isIOS && !isStandalone,
  };
}

export function getFriendlyDeviceLabel(): string {
  if (typeof window === 'undefined') return 'Dispositivo';
  const ua = window.navigator.userAgent.toLowerCase();
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const suffix = isStandalone ? ' (PWA)' : ' (Web)';

  if (/iphone/.test(ua)) return `iPhone${suffix}`;
  if (/ipad/.test(ua) || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)) {
    return `iPad${suffix}`;
  }
  if (/android/.test(ua)) return `Android${suffix}`;
  if (/mac os/.test(ua)) return `Mac${suffix}`;
  if (/windows/.test(ua)) return `Windows${suffix}`;
  return `Navegador${suffix}`;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function loadExpiryNotificationPrefs(): ExpiryNotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_EXPIRY_NOTIF_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_EXPIRY_NOTIF_PREFS;
    const parsed = JSON.parse(raw) as Partial<ExpiryNotificationPrefs>;
    const leadDays =
      typeof parsed.leadDays === 'number' && parsed.leadDays >= 1 && parsed.leadDays <= 14
        ? Math.round(parsed.leadDays)
        : 3;
    return {
      enabled: Boolean(parsed.enabled),
      leadDays,
    };
  } catch {
    return DEFAULT_EXPIRY_NOTIF_PREFS;
  }
}

export function saveExpiryNotificationPrefs(prefs: ExpiryNotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function toCompactTrackedItems(inventory: InventoryItem[]) {
  const out: Array<{
    id: string;
    name: string;
    expiryDate: string;
    expiryType: 'caducidad' | 'consumo_preferente';
  }> = [];

  for (const item of inventory) {
    if (item.quantity <= 0) continue;
    const resolved = resolveItemExpiry(item);
    if (resolved.expiryType === 'ninguna' || !resolved.expiryDate) continue;
    out.push({
      id: item.id,
      name: item.name,
      expiryDate: resolved.expiryDate,
      expiryType:
        resolved.expiryType === 'consumo_preferente' ? 'consumo_preferente' : 'caducidad',
    });
    if (out.length >= 300) break;
  }
  return out;
}

export function findExpiringItemsForAlert(
  inventory: InventoryItem[],
  leadDays: number
): ExpiringAlertItem[] {
  const results: ExpiringAlertItem[] = [];
  for (const item of inventory) {
    if (item.quantity <= 0) continue;
    const resolved = resolveItemExpiry(item);
    if (resolved.expiryType === 'ninguna' || !resolved.expiryDate) continue;
    const daysLeft = getDaysUntilExpiry(resolved.expiryDate);
    if (daysLeft === null) continue;
    if (daysLeft <= leadDays && daysLeft >= -2) {
      results.push({
        id: item.id,
        name: item.name,
        expiryDate: resolved.expiryDate,
        daysLeft,
        expiryEstimated: resolved.expiryEstimated,
      });
    }
  }
  return results.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'es'));
}

function formatDaysPhrase(daysLeft: number): string {
  if (daysLeft < 0) return 'caducado';
  if (daysLeft === 0) return 'caduca hoy';
  if (daysLeft === 1) return 'caduca mañana';
  return `en ${daysLeft} días`;
}

async function getActiveBrowserPushSubscription(): Promise<PushSubscription | null> {
  const env = getNotificationEnvironment();
  if (!env.pushSupported) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function fetchRemotePushStatus(): Promise<RemotePushStatus> {
  const fallback: RemotePushStatus = {
    configured: false,
    publicKey: null,
    cronConfigured: false,
    devices: [],
    currentDeviceSubscribed: false,
  };

  try {
    const [res, existingSub] = await Promise.all([
      authorizedFetch('/api/push/config', { method: 'GET' }),
      getActiveBrowserPushSubscription(),
    ]);
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      configured?: boolean;
      publicKey?: string | null;
      cronConfigured?: boolean;
      devices?: RemotePushDeviceSummary[];
    };

    return {
      configured: Boolean(data.configured),
      publicKey: data.publicKey || null,
      cronConfigured: Boolean(data.cronConfigured),
      devices: Array.isArray(data.devices) ? data.devices : [],
      currentDeviceSubscribed: Boolean(existingSub && data.configured),
    };
  } catch {
    return fallback;
  }
}

export async function registerRemoteWebPush(
  leadDays: number,
  inventory: InventoryItem[],
  options?: { householdId?: string; householdName?: string }
): Promise<{
  remoteActive: boolean;
  reason?: string;
  devices?: RemotePushDeviceSummary[];
}> {
  const env = getNotificationEnvironment();
  if (!env.pushSupported) {
    return { remoteActive: false, reason: 'push-unsupported' };
  }

  try {
    const configRes = await authorizedFetch('/api/push/config', { method: 'GET' });
    if (!configRes.ok) {
      return { remoteActive: false, reason: 'config-error' };
    }
    const config = (await configRes.json()) as {
      configured?: boolean;
      publicKey?: string | null;
    };
    if (!config.configured || !config.publicKey) {
      return { remoteActive: false, reason: 'vapid-not-configured' };
    }

    const reg = await navigator.serviceWorker.ready;
    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }

    const subJson = subscription.toJSON();
    const saveRes = await authorizedFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        householdId: options?.householdId || 'casa_principal',
        householdName: options?.householdName,
        subscription: subJson,
        deviceLabel: getFriendlyDeviceLabel(),
        leadDays,
        items: toCompactTrackedItems(inventory),
      }),
    });

    if (!saveRes.ok) {
      return { remoteActive: false, reason: 'subscribe-failed' };
    }

    const saved = (await saveRes.json()) as { devices?: RemotePushDeviceSummary[] };
    return {
      remoteActive: true,
      devices: Array.isArray(saved.devices) ? saved.devices : [],
    };
  } catch {
    return { remoteActive: false, reason: 'subscribe-exception' };
  }
}

export async function unregisterRemoteWebPush(): Promise<void> {
  try {
    const sub = await getActiveBrowserPushSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    await authorizedFetch('/api/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    }).catch(() => {});
  } catch {
    // Ignore cleanup errors
  }
}

const lastRemoteSyncByHousehold = new Map<string, string>();

export async function syncInventoryToRemotePush(
  inventory: InventoryItem[],
  options?: { force?: boolean; leadDays?: number; householdId?: string; householdName?: string }
): Promise<void> {
  const prefs = loadExpiryNotificationPrefs();
  const leadDays = options?.leadDays ?? prefs.leadDays;
  const householdId = options?.householdId || 'casa_principal';
  const compactItems = toCompactTrackedItems(inventory);
  const sub = prefs.enabled ? await getActiveBrowserPushSubscription() : null;

  const signature = `${householdId}::${leadDays}::${sub?.endpoint ? 'sub' : 'nosub'}::${compactItems
    .map((i) => `${i.id}:${i.expiryDate}`)
    .sort()
    .join('|')}`;

  if (!options?.force && signature === lastRemoteSyncByHousehold.get(householdId)) {
    return;
  }

  try {
    const res = await authorizedFetch('/api/push/sync', {
      method: 'POST',
      body: JSON.stringify({
        householdId,
        householdName: options?.householdName,
        items: compactItems,
        leadDays,
        ...(sub
          ? {
              subscription: sub.toJSON(),
              deviceLabel: getFriendlyDeviceLabel(),
            }
          : {}),
      }),
    });
    if (res.ok) {
      lastRemoteSyncByHousehold.set(householdId, signature);
    }
  } catch {
    // Silent background sync failure; next open/edit retries automatically
  }
}

export async function sendRemoteTestPush(
  inventory: InventoryItem[],
  options?: { delaySeconds?: number; leadDays?: number }
): Promise<{
  sent: boolean;
  mode: 'remote-vapid' | 'local-sw' | 'none';
  reason?: string;
}> {
  const prefs = loadExpiryNotificationPrefs();
  const leadDays = options?.leadDays ?? prefs.leadDays;
  const delaySeconds = options?.delaySeconds ?? 0;
  const expiring = findExpiringItemsForAlert(inventory, leadDays);

  const sub = await getActiveBrowserPushSubscription();
  if (sub) {
    try {
      const res = await authorizedFetch('/api/push/test', {
        method: 'POST',
        body: JSON.stringify({
          subscription: sub.toJSON(),
          deviceLabel: getFriendlyDeviceLabel(),
          leadDays,
          delaySeconds,
          expiringPreview: expiring.slice(0, 3).map((i) => ({
            name: i.name,
            daysLeft: i.daysLeft,
          })),
        }),
      });
      if (res.ok) {
        return { sent: true, mode: 'remote-vapid' };
      }
    } catch {
      // Fall through to local notification when offline or VAPID unconfigured
    }
  }

  if (delaySeconds > 0) {
    await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
  }

  const localRes = await dispatchExpiryNotification(inventory, {
    force: true,
    leadDays,
  });

  if (localRes.sent) {
    return { sent: true, mode: 'local-sw' };
  }
  return { sent: false, mode: 'none', reason: localRes.reason };
}

export async function requestExpiryNotificationPermission(
  inventory: InventoryItem[] = [],
  options?: { householdId?: string; householdName?: string }
): Promise<{
  granted: boolean;
  permission: NotificationPermission | 'unsupported';
  remoteActive: boolean;
}> {
  const env = getNotificationEnvironment();
  if (!env.supported) {
    return { granted: false, permission: 'unsupported', remoteActive: false };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission === 'granted') {
    const current = loadExpiryNotificationPrefs();
    saveExpiryNotificationPrefs({ ...current, enabled: true });

    // Best-effort Periodic Background Sync registration on Android Chrome PWA
    try {
      const reg = await navigator.serviceWorker.ready;
      const periodicSync = (
        reg as unknown as {
          periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
        }
      ).periodicSync;
      if (periodicSync) {
        await periodicSync.register('mi-casa-expiry-check', {
          minInterval: 12 * 60 * 60 * 1000, // 12 hours
        });
      }
    } catch {
      // Periodic Background Sync is optional and only granted on installed Android PWAs
    }

    // Attempt full Web Push (VAPID) subscription automatically when server VAPID keys are configured
    const remote = await registerRemoteWebPush(current.leadDays, inventory, options);

    return { granted: true, permission, remoteActive: remote.remoteActive };
  }

  return { granted: false, permission, remoteActive: false };
}

export async function syncExpiringSummaryToServiceWorker(items: ExpiringAlertItem[]): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    reg.active?.postMessage({
      type: 'SYNC_EXPIRING_ITEMS',
      payload: {
        updatedAt: getTodayISO(),
        items: items.slice(0, 10),
      },
    });
  } catch {
    // Ignore if SW not yet controlling page
  }
}

export async function dispatchExpiryNotification(
  inventory: InventoryItem[],
  options?: { force?: boolean; leadDays?: number; householdId?: string; householdName?: string }
): Promise<{ sent: boolean; count: number; reason?: string }> {
  const env = getNotificationEnvironment();
  if (!env.supported) {
    return { sent: false, count: 0, reason: 'unsupported' };
  }
  if (env.permission !== 'granted') {
    return { sent: false, count: 0, reason: 'not-granted' };
  }

  const prefs = loadExpiryNotificationPrefs();
  if (!options?.force && !prefs.enabled) {
    return { sent: false, count: 0, reason: 'disabled' };
  }

  const leadDays = options?.leadDays ?? prefs.leadDays;
  const householdId = options?.householdId || 'casa_principal';
  const householdSuffix = options?.householdName ? ` · ${options.householdName}` : '';
  const expiring = findExpiringItemsForAlert(inventory, leadDays);
  await syncExpiringSummaryToServiceWorker(expiring);

  if (expiring.length === 0) {
    if (!options?.force) {
      return { sent: false, count: 0, reason: 'none-expiring' };
    }
    await showNativeNotification(
      `Mi Casa${householdSuffix} · Avisos activos`,
      'Todo en orden: ahora mismo no tienes productos próximos a caducar.',
      '/mi-casa',
      `mi-casa-caducidad-test-${householdId}`
    );
    return { sent: true, count: 0 };
  }

  const today = getTodayISO();
  const storageKey = `${LAST_NOTIFIED_STORAGE_KEY}_${householdId}`;
  const signature = `${today}::${expiring.map((i) => `${i.id}:${i.daysLeft}`).join('|')}`;
  if (!options?.force) {
    try {
      const last = window.localStorage.getItem(storageKey);
      if (last === signature) {
        return { sent: false, count: expiring.length, reason: 'already-notified-today' };
      }
    } catch {
      // Continue
    }
  }

  const title =
    expiring.length === 1
      ? `Caducidad próxima: ${expiring[0].name}`
      : `${expiring.length} productos próximos a caducar`;

  const previewLines = expiring
    .slice(0, 3)
    .map((item) => `${item.name} (${formatDaysPhrase(item.daysLeft)})`)
    .join(', ');
  const extraCount = expiring.length > 3 ? ` y ${expiring.length - 3} más` : '';
  const body = `${previewLines}${extraCount}. Toca para revisarlos en ${options?.householdName || 'Mi casa'}.`;

  await showNativeNotification(
    title,
    body,
    '/mi-casa?filtro=caducidad',
    options?.force ? `mi-casa-caducidad-test-${householdId}` : `mi-casa-caducidad-${householdId}-${today}`
  );

  if (!options?.force) {
    try {
      window.localStorage.setItem(storageKey, signature);
    } catch {
      // Ignore storage errors
    }
  }

  return { sent: true, count: expiring.length };
}

async function showNativeNotification(
  title: string,
  body: string,
  url: string,
  tag: string
): Promise<void> {
  const notifOptions: NotificationOptions & { vibrate?: number[] } = {
    body,
    icon: '/chef-tomate-96.png',
    badge: '/pwa-192x192.png',
    tag,
    data: { url },
    vibrate: [150, 80, 150],
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notifOptions);
        return;
      }
    }
  } catch {
    // Fallback to Window Notification API below
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(title, notifOptions);
    n.onclick = () => {
      window.focus();
      window.location.href = url;
      n.close();
    };
  }
}
