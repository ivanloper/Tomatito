import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  clampLeadDays,
  getVapidConfig,
  listPublicPushDevices,
  removePushDevice,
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

  const cfg = getVapidConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      {
        error: 'Las claves VAPID no están configuradas todavía en el servidor.',
        code: 'vapid_not_configured',
      },
      { status: 503 }
    );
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

  const subscription = validatePushSubscription(body.subscription);
  if (!subscription) {
    return NextResponse.json(
      { error: 'La suscripción push del dispositivo no es válida o el endpoint no está permitido.' },
      { status: 400 }
    );
  }

  const deviceLabel =
    typeof body.deviceLabel === 'string' && body.deviceLabel.trim()
      ? body.deviceLabel.trim().slice(0, 60)
      : 'Móvil PWA';
  const leadDays = clampLeadDays(body.leadDays);

  const saved = upsertPushDevice({
    uid: authResult.user.uid,
    email: authResult.user.email,
    deviceLabel,
    subscription,
    leadDays,
    enabled: true,
  });

  if (Array.isArray(body.items)) {
    syncTrackedItems(sanitizeTrackedItems(body.items), hhAuth.householdId, householdName);
  }

  return NextResponse.json({
    ok: true,
    deviceId: saved.deviceId,
    devices: listPublicPushDevices(),
  });
}

export async function DELETE(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // Allow empty body if endpoint passed via query
  }

  const endpoint =
    typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const deviceId =
    typeof body.deviceId === 'string' ? body.deviceId.trim() : '';

  if (!endpoint && !deviceId) {
    return NextResponse.json(
      { error: 'Indica el dispositivo a desconectar.' },
      { status: 400 }
    );
  }

  const removed = removePushDevice({
    endpoint: endpoint || undefined,
    deviceId: deviceId || undefined,
    uid: authResult.user.uid,
  });

  return NextResponse.json({
    ok: true,
    removed,
    devices: listPublicPushDevices(),
  });
}
