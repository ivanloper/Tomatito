import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedHouseholdIds, requireAuthorizedRequest } from '@/lib/server-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  const authorizedHouseholds = getAuthorizedHouseholdIds(authResult.user.email);

  return NextResponse.json({
    authorized: true,
    uid: authResult.user.uid,
    email: authResult.user.email,
    name: authResult.user.name,
    authorizedHouseholds,
    multiHomeEnabled: authorizedHouseholds.length > 1,
  });
}
