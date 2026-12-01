const DISALLOWED_STORE_NAME_CHARS = /[<>`{}\\]/;
const DISALLOWED_PROTOCOL_PATTERN = /^(?:javascript|data|vbscript)\s*:/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes and validates an optional prefilled onboarding store name.
 * Shared between blog CTA URL builders and `/onboarding` entry parsing so
 * generated links and entry parsing never disagree.
 */
export function sanitizeOnboardingStoreName(
  value: string | null | undefined
): string | null {
  if (!value || hasControlChar(value)) {
    return null;
  }
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2 || cleaned.length > 60) {
    return null;
  }
  if (
    DISALLOWED_STORE_NAME_CHARS.test(cleaned) ||
    DISALLOWED_PROTOCOL_PATTERN.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

/**
 * Builds the `/auth/callback?next=...` redirect URL while preserving sanitized
 * onboarding entry parameters across OAuth and email-confirmation tabs.
 */
export function buildOnboardingAuthCallbackUrl(
  origin: string,
  entryQuery?: string
): string {
  const nextParam = entryQuery
    ? encodeURIComponent(`/onboarding?${entryQuery}`)
    : '/onboarding';
  return `${origin}/auth/callback?next=${nextParam}`;
}
