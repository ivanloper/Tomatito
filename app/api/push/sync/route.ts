import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  clampLeadDays,
  getVapidConfig,
  sanitizeTrackedItems,
  syncTrackedItems,
  upsertPushDevice,
  validatePushSubscription,
} from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
  if (!hhAuth.ok) {
    return hhAuth.response;
  }

  const householdName =
    typeof body.householdName === 'string' && body.householdName.trim()
      ? body.householdName.trim().slice(0, 80)
      : undefined;

  const items = sanitizeTrackedItems(body.items);
  const syncedCount = syncTrackedItems(items, hhAuth.householdId, householdName);

  let deviceSynced = false;
  if (body.subscription) {
    const validSub = validatePushSubscription(body.subscription);
    if (validSub) {
      upsertPushDevice({
        uid: authResult.user.uid,
        email: authResult.user.email,
        deviceLabel:
          typeof body.deviceLabel === 'string' && body.deviceLabel.trim()
            ? body.deviceLabel.trim().slice(0, 60)
            : 'Móvil PWA',
        subscription: validSub,
        leadDays: clampLeadDays(body.leadDays),
        enabled: true,
      });
      deviceSynced = true;
    }
  }

  const cfg = getVapidConfig();

  return NextResponse.json({
    ok: true,
    vapidConfigured: cfg.configured,
    syncedCount,
    deviceSynced,
  });
}
