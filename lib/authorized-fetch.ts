'use client';

import { signOut } from 'firebase/auth';
import { auth } from './firebase';

export const SESSION_INVALID_EVENT = 'mi-casa-session-invalid';

function dispatchSessionInvalid(message?: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(SESSION_INVALID_EVENT, {
        detail: { message: message || '' },
      })
    );
  }
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    dispatchSessionInvalid();
    return new Response(
      JSON.stringify({ error: 'Tu sesión no es válida. Vuelve a iniciar sesión.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const doRequest = async (forceRefresh: boolean) => {
    const token = await currentUser.getIdToken(forceRefresh);
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(input, { ...init, headers });
  };

  let res = await doRequest(false);

  // If token just expired, try once with a forced refresh before signing out
  if (res.status === 401) {
    try {
      res = await doRequest(true);
    } catch {
      // Fall through to revocation
    }
  }

  if (res.status === 401 || res.status === 403) {
    let message = '';
    try {
      const cloned = res.clone();
      const body = (await cloned.json()) as { error?: string };
      if (typeof body?.error === 'string') {
        message = body.error;
      }
    } catch {
      // Ignore parse failure
    }
    await signOut(auth).catch(() => {});
    dispatchSessionInvalid(message);
  }

  return res;
}
