import { NextRequest, NextResponse } from 'next/server';
import {
  ACCESS_DENIED_MESSAGE,
  SHARED_HOUSEHOLD_ID,
  canUserAccessHousehold,
  getAuthorizedHouseholdIds,
  verifyAndAuthorizeIdToken,
  VerifiedAuthorizedUser,
} from './token-verifier';

export { ACCESS_DENIED_MESSAGE, canUserAccessHousehold, getAuthorizedHouseholdIds };

export type RouteAuthResult =
  | { ok: true; user: VerifiedAuthorizedUser }
  | { ok: false; response: NextResponse };

export type HouseholdAuthResult =
  | { ok: true; householdId: string }
  | { ok: false; response: NextResponse };

export function resolveAuthorizedHouseholdId(
  user: VerifiedAuthorizedUser,
  body?: Record<string, unknown> | null
): HouseholdAuthResult {
  const explicitId =
    body && typeof body.householdId === 'string' && body.householdId.trim()
      ? body.householdId.trim()
      : '';
  const nestedHousehold =
    body && body.household && typeof body.household === 'object'
      ? (body.household as { id?: unknown })
      : null;
  const nestedId =
    nestedHousehold && typeof nestedHousehold.id === 'string' && nestedHousehold.id.trim()
      ? nestedHousehold.id.trim()
      : '';

  const candidateId = explicitId || nestedId || SHARED_HOUSEHOLD_ID;

  if (!canUserAccessHousehold(user.email, candidateId)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'No tienes permiso para acceder a los datos de esta casa.',
          code: 'household_forbidden',
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, householdId: candidateId };
}

export async function requireAuthorizedRequest(
  req: NextRequest
): Promise<RouteAuthResult> {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim() || '';

  if (!idToken) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Debes iniciar sesión con una cuenta autorizada.',
          code: 'missing_token',
        },
        { status: 401 }
      ),
    };
  }

  try {
    const outcome = await verifyAndAuthorizeIdToken(idToken);
    if (!outcome.ok) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: outcome.message,
            code: outcome.code,
          },
          { status: outcome.status }
        ),
      };
    }

    return { ok: true, user: outcome.user };
  } catch (err) {
    console.error('Error al verificar la sesión:', err);
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'No se ha podido verificar tu sesión en este momento.',
          code: 'verification_error',
        },
        { status: 503 }
      ),
    };
  }
}
