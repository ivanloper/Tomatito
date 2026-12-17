import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import { consumePendingOperation } from '@/lib/tomatito-tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-side confirmation & idempotency gate for Level 2 / Level 3 Tomatito actions.
 * Re-verifies Firebase ID token + allowlist + household ownership + operation ownership
 * before returning the validated payload for real Firestore persistence.
 */
export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const operationId = typeof body.operationId === 'string' ? body.operationId.trim() : '';

    if (!operationId || !/^op_[a-zA-Z0-9_]+$/.test(operationId)) {
      return NextResponse.json(
        { error: 'Identificador de operación no válido.' },
        { status: 400 }
      );
    }

    const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
    if (!hhAuth.ok) {
      return hhAuth.response;
    }

    const result = consumePendingOperation(
      authResult.user.email,
      operationId,
      body.householdId ? hhAuth.householdId : undefined
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      approved: true,
      householdId: result.householdId,
      action: result.action,
    });
  } catch (error) {
    console.error('Error en /api/ai/tomatito/execute:', error);
    return NextResponse.json(
      { error: 'No se pudo confirmar la operación en este momento.' },
      { status: 500 }
    );
  }
}
