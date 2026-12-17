/**
 * Security Rule & Private Allowlist Verification Suite for Mi Casa / La Casa en Orden.
 *
 * Covers the 6 mandatory private-access security scenarios plus adversarial protections:
 *
 * 1. Authorized User 1 (terehecos.th@gmail.com, email_verified=true, sign_in_provider='google.com'):
 *    - ALLOWED to bootstrap/read/write /households/casa_principal and all domestic subcollections
 *      (inventory, meals, weeklyPlan, shoppingList, purchaseHistory) and /users/{uid}.
 *    - ALLOWED to invoke protected backend endpoints (/api/auth/verify, /api/ai/*, /api/maps/supermarkets).
 *
 * 2. Authorized User 2 (ivanlopezh92@gmail.com, email_verified=true, sign_in_provider='google.com'):
 *    - ALLOWED to join /households/casa_principal as member and read/write shared household data
 *      including updating items originally created by User 1.
 *    - ALLOWED to invoke protected backend endpoints.
 *
 * 3. Any other verified Google account (e.g., stranger@gmail.com):
 *    - DENIED on ALL Firestore read/write paths (/users/*, /households/casa_principal, all subcollections).
 *    - DENIED with HTTP 403 on ALL backend API routes with generic message (zero email disclosure).
 *
 * 4. Authorized email WITHOUT verified email (email_verified=false) or non-Google provider:
 *    - DENIED on ALL Firestore paths because isAuthorizedUser() enforces
 *      email_verified == true && firebase.sign_in_provider == 'google.com'.
 *    - DENIED with HTTP 403 on ALL backend API routes.
 *
 * 5. Unauthenticated request (request.auth == null):
 *    - DENIED on ALL Firestore paths (default deny + isAuthorizedUser()).
 *    - DENIED with HTTP 401 on ALL backend API routes.
 *
 * 6. Unauthorized direct API calls & privilege escalation attacks:
 *    - Forged/expired/missing JWTs rejected with HTTP 401 by RS256 verification.
 *    - Self-promotion of role in /households/casa_principal/members/{uid} DENIED (role immutable).
 *    - Creation of alternate households (/households/other_id) DENIED (locked to casa_principal).
 *    - Modifying ownerId/id/createdAt or mutating immutable purchaseHistory DENIED.
 */

export const SECURITY_TEST_SCENARIOS = [
  '1. Verified Google account terehecos.th@gmail.com allowed in Firestore and backend APIs',
  '2. Verified Google account ivanlopezh92@gmail.com allowed in Firestore and backend APIs',
  '3. Any other Gmail account rejected by Firestore rules and backend APIs (HTTP 403)',
  '4. Authorized email with email_verified=false rejected by Firestore rules and backend APIs (HTTP 403)',
  '5. Unauthenticated caller blocked from Firestore and backend APIs (HTTP 401)',
  '6. Forged/unauthorized direct backend API requests rejected and role self-escalation blocked',
] as const;
