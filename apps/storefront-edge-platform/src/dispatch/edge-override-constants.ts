export const MAX_EDGE_OVERRIDE_TTL_SECONDS = 86_400;
export const CLOCK_SKEW_TOLERANCE_SECONDS = 30;
export const EDGE_DRAFT_COOKIE_NAME = 'baci-edge-draft';
export const EDGE_AUTH_COOKIE_NAME = 'baci-edge-auth';
export const CANONICAL_DRAFT_PROOF_MATERIAL = 'baci-draft-mode-enabled:v1';

const ALLOWED_SET_COOKIE_DRAFTS = new Set([
  '__prerender_bypass',
  '__next_preview_data',
]);

export function isOriginApiCookieName(
  cookieName: string,
  merchantId?: string
): boolean {
  if (cookieName === '__Host-csrf-token' || cookieName === 'csrf-token')
    return true;
  const normId = merchantId?.trim().toLowerCase();
  if (!normId) return false;
  return (
    cookieName === `baci-cart-${normId}` ||
    cookieName === `baci-cart-hint-${normId}` ||
    cookieName === `baci-checkout-recovery-${normId}` ||
    cookieName === `baci-checkout-reconcile-${normId}`
  );
}

export function isSupabaseAuthCookieName(cookieName: string): boolean {
  const normalized = cookieName.toLowerCase();
  return (
    normalized === 'supabase-auth-token' ||
    normalized.startsWith('supabase-auth-token.') ||
    (normalized.startsWith('sb-') &&
      normalized.includes('auth-token') &&
      !normalized.endsWith('-code-verifier'))
  );
}

export function extractAllowedOriginSetCookies(
  headers: Headers,
  merchantId?: string
): string[] {
  const single = headers.get('set-cookie');
  const rawList =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : single
        ? [single]
        : [];
  return rawList.filter((line) => {
    if (!line || line.length > 4_096 || /[\r\n\0]/.test(line)) return false;
    const eq = line.indexOf('=');
    if (eq <= 0) return false;
    const name = line.slice(0, eq).trim();
    return (
      ALLOWED_SET_COOKIE_DRAFTS.has(name) ||
      name === EDGE_DRAFT_COOKIE_NAME ||
      name === EDGE_AUTH_COOKIE_NAME ||
      isSupabaseAuthCookieName(name) ||
      isOriginApiCookieName(name, merchantId)
    );
  });
}
