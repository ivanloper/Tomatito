import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest } from '@/lib/server-auth';
import {
  clampLeadDays,
  isAllowedPushEndpoint,
  sendTestPushToUser,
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

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // Allow empty body
  }

  // If the client sends its active subscription alongside the test call, refresh it first
  let endpoint: string | undefined;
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
      endpoint = validSub.endpoint;
    }
  } else if (typeof body.endpoint === 'string' && isAllowedPushEndpoint(body.endpoint)) {
    endpoint = body.endpoint;
  }

  const rawDelay = Number(body.delaySeconds ?? 0);
  const delaySeconds = Number.isFinite(rawDelay) ? Math.max(0, Math.min(10, Math.round(rawDelay))) : 0;

  const expiringPreview: Array<{ name: string; daysLeft: number }> = [];
  if (Array.isArray(body.expiringPreview)) {
    for (const entry of body.expiringPreview.slice(0, 5)) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '';
      const daysLeft = Number(obj.daysLeft);
      if (name && Number.isFinite(daysLeft)) {
        expiringPreview.push({ name, daysLeft: Math.round(daysLeft) });
      }
    }
  }

  if (delaySeconds > 0) {
    await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
  }

  const result = await sendTestPushToUser({
    uid: authResult.user.uid,
    endpoint,
    expiringPreview,
  });

  if (!result.vapidConfigured) {
    return NextResponse.json(
      {
        ok: false,
        vapidConfigured: false,
        error: 'Claves VAPID pendientes de configurar en el servidor.',
      },
      { status: 503 }
    );
  }

  if (result.sentCount === 0) {
    return NextResponse.json(
      {
        ok: false,
        vapidConfigured: true,
        sentCount: 0,
        error: result.error || 'No se encontró ningún dispositivo suscrito.',
      },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    vapidConfigured: true,
    sentCount: result.sentCount,
    removedExpiredCount: result.removedExpiredCount,
  });
}
