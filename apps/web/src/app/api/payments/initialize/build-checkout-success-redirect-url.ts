import type { NextRequest } from 'next/server';

function normalizeHostname(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase();
}

function isRootStorefrontHost(hostname: string, rootDomain: string): boolean {
  const normalizedHostname = normalizeHostname(hostname);
  const normalizedRootDomain = normalizeHostname(rootDomain);

  return (
    normalizedHostname === normalizedRootDomain ||
    normalizedHostname === `www.${normalizedRootDomain}`
  );
}

function getPublicRequestUrlParts(request: NextRequest) {
  const headerHost =
    request.headers.get('host')?.split(',')[0]?.trim() || request.nextUrl.host;
  const headerProtocol =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    request.nextUrl.protocol.replace(/:$/, '');
  const origin = headerHost
    ? `${headerProtocol || 'https'}://${headerHost}`
    : request.nextUrl.origin;

  return {
    hostname: normalizeHostname(headerHost || request.nextUrl.hostname),
    origin,
  };
}

function shouldPrefixCheckoutSuccessWithSlug(
  request: NextRequest,
  merchantSlug: string,
  rootDomain: string
): boolean {
  const { hostname, origin } = getPublicRequestUrlParts(request);
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      if (refererUrl.origin === origin) {
        return (
          refererUrl.pathname === `/${merchantSlug}` ||
          refererUrl.pathname.startsWith(`/${merchantSlug}/`)
        );
      }
    } catch {
      // Fall through to host-based detection.
    }
  }

  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.vercel.app') ||
    isRootStorefrontHost(hostname, rootDomain)
  );
}

/**
 * Builds the provider return URL for hosted Paystack / Korapay checkouts.
 *
 * Web storefront checkouts on custom domains (e.g. `ogabassey.com`) must
 * return to the same storefront origin so PostHog identity, cart storage, and
 * session cookies survive the redirect. API-host / referer-less root requests
 * (such as native mobile apps) retain the canonical merchant subdomain URL.
 */
export function buildCheckoutSuccessRedirectUrl(input: {
  merchantSlug: string;
  protocol: string;
  reference: string;
  request: NextRequest;
  rootDomain: string;
}): string {
  const { merchantSlug, protocol, reference, request, rootDomain } = input;
  const fallbackUrl = `${protocol}://${merchantSlug}.${rootDomain}/checkout/success?reference=${encodeURIComponent(reference)}`;
  const { hostname, origin } = getPublicRequestUrlParts(request);
  const normalizedRootDomain = normalizeHostname(rootDomain);
  const referer = request.headers.get('referer');

  if (
    !hostname ||
    hostname === `api.${normalizedRootDomain}` ||
    (isRootStorefrontHost(hostname, rootDomain) && !referer)
  ) {
    return fallbackUrl;
  }

  const slugPrefix = shouldPrefixCheckoutSuccessWithSlug(
    request,
    merchantSlug,
    rootDomain
  )
    ? `/${merchantSlug}`
    : '';

  return `${origin}${slugPrefix}/checkout/success?reference=${encodeURIComponent(reference)}`;
}
