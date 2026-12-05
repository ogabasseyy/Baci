interface StorefrontPathPrefixHeaders {
  get(name: string): string | null;
}

interface StorefrontPathPrefixMerchant {
  custom_domain?: string | null;
  slug: string;
}

function normalizeHeaderValue(value: string | null | undefined) {
  return value?.trim().toLowerCase() || null;
}

function normalizeCustomDomainValue(value: string | null | undefined) {
  const trimmed = value?.trim();

  if (!trimmed) {
    return null;
  }

  const withoutScheme = trimmed.replace(/^https?:\/\//i, '');
  const hostname = withoutScheme.split('/')[0]?.trim().toLowerCase();

  return hostname || null;
}

function normalizeHostnameValue(value: string | null | undefined) {
  const normalized = normalizeCustomDomainValue(value);

  return normalized?.split(':')[0] || null;
}

function stripWwwPrefix(hostname: string | null) {
  return hostname?.replace(/^www\./, '') || null;
}

export function getStorefrontPathPrefix(
  headersList: StorefrontPathPrefixHeaders,
  merchant: StorefrontPathPrefixMerchant | string
) {
  const merchantSlug = typeof merchant === 'string' ? merchant : merchant.slug;
  const merchantCustomDomain = stripWwwPrefix(
    typeof merchant === 'string'
      ? null
      : normalizeHostnameValue(merchant.custom_domain)
  );
  const normalizedMerchantSlug = normalizeHeaderValue(merchantSlug);
  const requestHost = normalizeHostnameValue(
    headersList.get('x-forwarded-host') ?? headersList.get('host')
  );
  const requestHostApex = stripWwwPrefix(requestHost);
  const requestMerchantSlug = normalizeHeaderValue(
    headersList.get('x-merchant-slug')
  );
  const requestCustomDomain = stripWwwPrefix(
    normalizeHostnameValue(headersList.get('x-custom-domain'))
  );
  const servedAtSubdomainRoot =
    normalizedMerchantSlug !== null &&
    requestMerchantSlug === normalizedMerchantSlug &&
    (requestHost === null ||
      requestHost.startsWith(`${normalizedMerchantSlug}.`));
  const servedAtCustomDomainRoot =
    merchantCustomDomain !== null &&
    requestCustomDomain === merchantCustomDomain &&
    (requestHostApex === null || requestHostApex === merchantCustomDomain);
  // A rewritten domain route can retain only the forwarded host. For public
  // links, require the route itself to name the configured domain as well.
  // A host alone must never remove a normal merchant's path prefix.
  const servedAtRewrittenDomainRoot =
    merchantCustomDomain?.includes('.') &&
    stripWwwPrefix(normalizedMerchantSlug) === merchantCustomDomain &&
    requestHostApex === merchantCustomDomain &&
    headersList.get('x-custom-domain') === null &&
    headersList.get('x-merchant-slug') === null &&
    headersList.get('x-merchant-domain') === null;
  const servedAtDomainRoot =
    servedAtSubdomainRoot ||
    servedAtCustomDomainRoot ||
    servedAtRewrittenDomainRoot;

  return servedAtDomainRoot ? '' : `/${merchantSlug}`;
}

export function resolveStorefrontPathHref(pathPrefix: string, href: string) {
  if (href.startsWith('http://') || href.startsWith('https://')) {
    return href;
  }

  const normalizedPathPrefix = pathPrefix.replace(/\/+$/g, '');

  if (href === '/') {
    return normalizedPathPrefix || '/';
  }

  const normalizedHref = `/${href.replace(/^\/+/, '')}`;

  if (
    normalizedPathPrefix &&
    (normalizedHref === normalizedPathPrefix ||
      normalizedHref.startsWith(`${normalizedPathPrefix}/`))
  ) {
    return normalizedHref;
  }

  return `${normalizedPathPrefix}${normalizedHref}`;
}
