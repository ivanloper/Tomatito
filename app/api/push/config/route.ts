import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest } from '@/lib/server-auth';
import { getVapidConfig, listPublicPushDevices } from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  const cfg = getVapidConfig();
  const devices = listPublicPushDevices();

  return NextResponse.json({
    configured: cfg.configured,
    publicKey: cfg.publicKey,
    cronConfigured: cfg.cronConfigured,
    devices,
  });
}
