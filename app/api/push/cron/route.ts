import { NextRequest, NextResponse } from 'next/server';
import { runExpiryPushCheck, verifyCronBearerSecret } from '@/lib/web-push-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleCron(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!verifyCronBearerSecret(authHeader)) {
    return NextResponse.json(
      { error: 'No autorizado para ejecutar el programador de avisos.' },
      { status: 401 }
    );
  }

  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const summary = await runExpiryPushCheck({ force });

    return NextResponse.json({
      ok: true,
      ...summary,
    });
  } catch (error) {
    console.error('Error en /api/push/cron:', error);
    return NextResponse.json(
      { ok: false, error: 'Error al ejecutar el programador de avisos.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}
