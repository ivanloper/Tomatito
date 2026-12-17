import crypto from 'node:crypto';
import firebaseConfig from '../firebase-applet-config.json';

export const ACCESS_DENIED_MESSAGE =
  'Lo sentimos, esta aplicación es privada. Tu cuenta de Google no tiene permiso para acceder';

export const IVAN_EMAIL = 'ivanlopezh92@gmail.com';
export const TERE_EMAIL = 'terehecos.th@gmail.com';
export const SHARED_HOUSEHOLD_ID = 'casa_principal';
export const MADRID_HOUSEHOLD_ID = 'home_madrid';

// Strictly private server-only allowlist (never exposed to client bundles or error messages)
const AUTHORIZED_EMAILS = new Set<string>([TERE_EMAIL, IVAN_EMAIL]);

export function getAuthorizedHouseholdIds(email: string): string[] {
  const normalized = email.trim().toLowerCase();
  if (normalized === IVAN_EMAIL) {
    return [SHARED_HOUSEHOLD_ID, MADRID_HOUSEHOLD_ID];
  }
  if (normalized === TERE_EMAIL) {
    return [SHARED_HOUSEHOLD_ID];
  }
  return [];
}

export function canUserAccessHousehold(email: string, householdId: string): boolean {
  if (!householdId || typeof householdId !== 'string') return false;
  return getAuthorizedHouseholdIds(email).includes(householdId.trim());
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

export interface DecodedFirebaseClaims {
  aud?: string;
  iss?: string;
  sub?: string;
  user_id?: string;
  iat?: number;
  exp?: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  firebase?: {
    sign_in_provider?: string;
    identities?: Record<string, unknown>;
  };
}

export interface VerifiedAuthorizedUser {
  uid: string;
  email: string;
  emailVerified: true;
  signInProvider: 'google.com';
  name: string;
}

export type AuthorizationOutcome =
  | { ok: true; user: VerifiedAuthorizedUser }
  | { ok: false; status: 401 | 403; code: string; message: string };

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

function parseJsonSegment<T>(segment: string): T | null {
  try {
    return JSON.parse(decodeBase64Url(segment).toString('utf8')) as T;
  } catch {
    return null;
  }
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`No se pudieron obtener los certificados de autenticación (${res.status}).`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  certCache = {
    certs,
    expiresAt: now + maxAgeSeconds * 1000,
  };
  return certs;
}

export function authorizeDecodedClaims(
  claims: DecodedFirebaseClaims,
  projectId: string = firebaseConfig.projectId,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): AuthorizationOutcome {
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (claims.aud !== projectId) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_audience',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  if (claims.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_issuer',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  const uid = typeof claims.sub === 'string' ? claims.sub.trim() : '';
  if (!uid || uid.length > 128) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_subject',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) {
    return {
      ok: false,
      status: 401,
      code: 'token_expired',
      message: 'Tu sesión ha caducado. Vuelve a iniciar sesión con Google.',
    };
  }

  // Allow 60s clock skew for iat/auth_time
  const skew = 60;
  if (typeof claims.iat !== 'number' || claims.iat > nowSeconds + skew) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_iat',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  if (typeof claims.auth_time === 'number' && claims.auth_time > nowSeconds + skew) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_auth_time',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  const provider = claims.firebase?.sign_in_provider;
  if (provider !== 'google.com') {
    return {
      ok: false,
      status: 403,
      code: 'provider_not_allowed',
      message: ACCESS_DENIED_MESSAGE,
    };
  }

  if (claims.email_verified !== true) {
    return {
      ok: false,
      status: 403,
      code: 'email_not_verified',
      message: ACCESS_DENIED_MESSAGE,
    };
  }

  const normalizedEmail =
    typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';

  if (!normalizedEmail || !AUTHORIZED_EMAILS.has(normalizedEmail)) {
    return {
      ok: false,
      status: 403,
      code: 'email_not_authorized',
      message: ACCESS_DENIED_MESSAGE,
    };
  }

  return {
    ok: true,
    user: {
      uid,
      email: normalizedEmail,
      emailVerified: true,
      signInProvider: 'google.com',
      name: typeof claims.name === 'string' ? claims.name.trim() : '',
    },
  };
}

export async function verifyAndAuthorizeIdToken(
  idToken: string
): Promise<AuthorizationOutcome> {
  if (!idToken || typeof idToken !== 'string') {
    return {
      ok: false,
      status: 401,
      code: 'missing_token',
      message: 'Debes iniciar sesión con una cuenta autorizada.',
    };
  }

  const parts = idToken.trim().split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      status: 401,
      code: 'malformed_token',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = parseJsonSegment<{ alg?: string; kid?: string }>(headerB64);
  const payload = parseJsonSegment<DecodedFirebaseClaims>(payloadB64);

  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_header',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  let certs = await getGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getGooglePublicCerts(true);
    certPem = certs[header.kid];
  }

  if (!certPem) {
    return {
      ok: false,
      status: 401,
      code: 'unknown_kid',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  let signatureValid = false;
  try {
    const signature = decodeBase64Url(signatureB64);
    signatureValid = verifier.verify(certPem, signature);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_signature',
      message: 'Tu sesión no es válida. Vuelve a iniciar sesión.',
    };
  }

  return authorizeDecodedClaims(payload, firebaseConfig.projectId);
}
