export const MAX_CSP_ORIGINS_PER_DIRECTIVE = 16;

export interface ExperienceCspAllowlist {
  scriptOrigins: string[];
  connectOrigins: string[];
  imgOrigins: string[];
}

export interface ExperienceCspAllowlistInput {
  scriptOrigins?: readonly string[];
  connectOrigins?: readonly string[];
  imgOrigins?: readonly string[];
}

export function normalizeHttpsOrigin(rawOrigin: string): string {
  if (typeof rawOrigin !== 'string') {
    throw new Error('CSP allowlist origin must be a string');
  }
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.includes('*') || /\s/.test(trimmed)) {
    throw new Error(`Invalid CSP allowlist origin: "${rawOrigin}"`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid CSP allowlist URL: "${rawOrigin}"`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    trimmed.replace(/\/$/, '').toLowerCase() !== parsed.origin.toLowerCase()
  ) {
    throw new Error(
      `CSP allowlist entry must be a bare HTTPS origin: "${rawOrigin}"`
    );
  }
  return parsed.origin.toLowerCase();
}

function normalizeOriginDirective(
  directive: keyof ExperienceCspAllowlist,
  origins: readonly string[] | undefined
): string[] {
  if (!origins || origins.length === 0) return [];
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of origins) {
    const normalized = normalizeHttpsOrigin(raw);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      deduped.push(normalized);
    }
  }
  if (deduped.length > MAX_CSP_ORIGINS_PER_DIRECTIVE) {
    throw new Error(
      `CSP directive "${directive}" exceeds maximum of ${MAX_CSP_ORIGINS_PER_DIRECTIVE} origins`
    );
  }
  return deduped;
}

/**
 * Validates and normalizes `manifest.cspAllowlist` entries into deduplicated,
 * bare lowercase HTTPS origins compatible with `@baci/storefront-compiler`.
 */
export function defineCspAllowlist(
  input: ExperienceCspAllowlistInput = {}
): ExperienceCspAllowlist {
  return {
    scriptOrigins: normalizeOriginDirective(
      'scriptOrigins',
      input.scriptOrigins
    ),
    connectOrigins: normalizeOriginDirective(
      'connectOrigins',
      input.connectOrigins
    ),
    imgOrigins: normalizeOriginDirective('imgOrigins', input.imgOrigins),
  };
}
