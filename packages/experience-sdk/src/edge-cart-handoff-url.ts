import { normalizeMerchantSlug } from './edge-cart-storage';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOT_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;

export interface ValidatedTrustedHandoff {
  url: string;
  handoffId: string;
  token: string;
}

/**
 * Enforces the trusted Baci checkout handoff destination contract:
 * `https://<merchantSlug>.<rootDomain>/cart#handoff=ch1...&hid=<uuid>`.
 * Rejects custom domains, non-HTTPS protocols, credentials, query strings,
 * or malformed fragment capabilities.
 */
export function validateTrustedHandoffUrl(
  rawUrl: string,
  merchantSlug: string,
  rootDomain: string = 'usebaci.com'
): ValidatedTrustedHandoff {
  const slug = normalizeMerchantSlug(merchantSlug);
  const normalizedRoot = rootDomain.trim().toLowerCase();
  if (!ROOT_DOMAIN_RE.test(normalizedRoot) || normalizedRoot.includes('..')) {
    throw new Error(`Invalid trusted root domain: "${rootDomain}"`);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed checkout handoff URL');
  }
  const expectedHost = `${slug}.${normalizedRoot}`;
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    parsed.hostname.toLowerCase() !== expectedHost ||
    parsed.pathname !== '/cart' ||
    parsed.search !== '' ||
    !parsed.hash.startsWith('#')
  ) {
    throw new Error(
      `Untrusted checkout handoff destination (expected https://${expectedHost}/cart#...)`
    );
  }

  const fragmentParams = new URLSearchParams(parsed.hash.slice(1));
  const token = fragmentParams.get('handoff')?.trim() ?? '';
  const handoffId = fragmentParams.get('hid')?.trim() ?? '';
  if (
    !token.startsWith('ch1.') ||
    token.length < 6 ||
    token.length > 2048 ||
    /\s/.test(token) ||
    !UUID_RE.test(handoffId)
  ) {
    throw new Error('Invalid checkout handoff token or handoff ID');
  }

  return {
    url: `https://${expectedHost}/cart#handoff=${encodeURIComponent(token)}&hid=${handoffId.toLowerCase()}`,
    handoffId: handoffId.toLowerCase(),
    token,
  };
}
