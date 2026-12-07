import { NextResponse } from 'next/server';
import {
  type LlmsLink,
  PLATFORM_AUTH_LINKS,
  PLATFORM_OPTIONAL_LINKS,
  PLATFORM_PRIMARY_LINKS,
  STOREFRONT_FEATURE_LINKS,
  STOREFRONT_OPTIONAL_LINKS,
  STOREFRONT_PRIMARY_LINKS,
} from '@/config/llms-links';
import { STOREFRONT_AGENT_ROUTES } from '@/config/storefront-agent-routes';
import { STOREFRONT_FEED_ROUTES } from '@/config/storefront-feed-routes';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  isOgabasseyAgentHostname,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import { sanitizeMarkdownText } from '@/lib/llms-markdown-sanitize';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import {
  buildAgentDiscoveryDisabledResponse,
  isStorefrontAgentDiscoveryAllowed,
  resolveStorefrontLlmsSummary,
} from '@/lib/storefront-brand-settings';

export type LlmsSurface = 'platform-admin' | 'merchant-storefront';

const DEFAULT_ROOT_DOMAIN = 'usebaci.com';
const CACHE_CONTROL =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
const VERCEL_CDN_CACHE_CONTROL =
  'public, s-maxage=86400, stale-while-revalidate=86400';

function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .split(':')[0]
    .replace(/^www\./, '');
}

export function detectLlmsSurface(
  hostname: string,
  rootDomain: string,
  requestHeaders?: Headers
): LlmsSurface {
  if (
    requestHeaders?.get('x-merchant-slug') ||
    requestHeaders?.get('x-custom-domain')
  ) {
    return 'merchant-storefront';
  }

  const normalizedHost = normalizeHostname(hostname);
  const normalizedRoot = normalizeHostname(rootDomain || DEFAULT_ROOT_DOMAIN);

  if (
    normalizedHost === normalizedRoot ||
    normalizedHost === 'localhost' ||
    normalizedHost === '127.0.0.1' ||
    normalizedHost.endsWith('.vercel.app')
  ) {
    return 'platform-admin';
  }

  return 'merchant-storefront';
}

function formatLinkList(baseUrl: string, links: readonly LlmsLink[]): string[] {
  return links.map(
    ({ title, path, note }) => `- [${title}](${baseUrl}${path}): ${note}`
  );
}

function buildPlatformLlms(baseUrl: string, full: boolean): string {
  const details = full
    ? [
        'This file is for the Baci platform domain. It describes the merchant admin, builder, and platform discovery surface.',
        'Authenticated routes such as `/dashboard` and many `/api/*` endpoints require a signed-in merchant session.',
        'Treat the public marketing pages as canonical for pricing, product positioning, and platform capabilities.',
      ]
    : [
        'This file is for the Baci platform domain and focuses on the merchant admin and AI store builder surface.',
      ];

  return [
    '# Baci Admin',
    '',
    '> Baci is an AI-native commerce platform for merchants. This file describes the platform domain used for merchant onboarding, authentication, dashboard operations, and admin tooling.',
    '',
    ...details,
    '',
    '## Primary',
    ...formatLinkList(baseUrl, PLATFORM_PRIMARY_LINKS),
    '',
    '## Authenticated',
    ...formatLinkList(
      baseUrl,
      full ? PLATFORM_AUTH_LINKS : PLATFORM_AUTH_LINKS.slice(0, 1)
    ),
    '',
    '## Read-Only Guidance',
    '- Prefer public marketing pages, docs, and `openapi.json` for factual answers.',
    '- Treat `/dashboard`, `/builder`, and non-public `/api/*` routes as auth-gated surfaces.',
    '- Do not attempt mutations, merchant settings changes, payment actions, or staff actions unless explicitly requested by the user.',
    '',
    '## Guidance',
    `- [Robots](${baseUrl}/robots.txt): Crawl policy for the platform domain`,
    `- [Full LLM Context](${baseUrl}/llms-full.txt): Expanded platform/admin guidance`,
    `- [Well-Known Alias](${baseUrl}/.well-known/llms.txt): Compatibility alias for clients that probe under /.well-known`,
    '',
    '## Optional',
    ...formatLinkList(baseUrl, PLATFORM_OPTIONAL_LINKS),
    '',
  ].join('\n');
}

function isOgabasseyFallbackRequest(
  hostname: string,
  requestHeaders?: Headers
): boolean {
  if (isOgabasseyAgentHostname(hostname)) {
    return true;
  }

  const headerSlug = requestHeaders
    ?.get('x-merchant-slug')
    ?.trim()
    .toLowerCase();
  if (headerSlug === 'ogabassey') {
    return true;
  }

  const headerDomain = requestHeaders
    ?.get('x-custom-domain')
    ?.trim()
    .toLowerCase();
  return headerDomain ? isOgabasseyAgentHostname(headerDomain) : false;
}

function isRepairsEnabledForMerchant(
  merchant: CachedMerchant | null | undefined,
  hostname: string,
  requestHeaders?: Headers
): boolean {
  if (merchant) {
    return (
      merchant.template_id === OGABASSEY_TEMPLATE_ID ||
      isRepairsCatalogEnabled({
        businessType: merchant.business_type,
        repairsCatalogEnabled:
          merchant.feature_settings?.repairs_catalog_enabled,
      })
    );
  }

  return isOgabasseyFallbackRequest(hostname, requestHeaders);
}

function isOgabasseyTemplateUtilityEnabled(
  merchant: CachedMerchant | null | undefined,
  hostname: string,
  requestHeaders?: Headers
): boolean {
  if (merchant) {
    return merchant.template_id === OGABASSEY_TEMPLATE_ID;
  }

  return isOgabasseyFallbackRequest(hostname, requestHeaders);
}

function buildStorefrontContactLines(
  merchant: CachedMerchant | null | undefined
): string[] {
  if (!merchant) {
    return [];
  }

  const supportEmail = sanitizeMarkdownText(
    merchant.support_email?.trim() || merchant.email?.trim()
  );
  const supportPhone = sanitizeMarkdownText(
    merchant.support_phone?.trim() || merchant.phone?.trim()
  );
  const address = sanitizeMarkdownText(merchant.business_address?.trim());

  const lines = [
    supportEmail ? `- Support email: ${supportEmail}` : '',
    supportPhone ? `- Support phone: ${supportPhone}` : '',
    address ? `- Address: ${address}` : '',
  ].filter(Boolean);

  return lines.length > 0 ? ['', '## Support & Contact', ...lines] : [];
}

function buildStorefrontLlms(
  baseUrl: string,
  full: boolean,
  hostname: string,
  merchant?: CachedMerchant | null,
  requestHeaders?: Headers
): string {
  const storeName =
    sanitizeMarkdownText(merchant?.business_name?.trim()) ||
    (isOgabasseyFallbackRequest(hostname, requestHeaders)
      ? 'Ogabassey'
      : 'Storefront');
  const taglineOrDescription = sanitizeMarkdownText(
    resolveStorefrontLlmsSummary(merchant) ||
      merchant?.site_description?.trim() ||
      merchant?.site_tagline?.trim()
  );
  const summaryQuote =
    taglineOrDescription ||
    `This domain serves the ${storeName} online storefront. Use it for catalog discovery, product detail understanding, customer policies, and shopping flows.`;

  const repairsEnabled = isRepairsEnabledForMerchant(
    merchant,
    hostname,
    requestHeaders
  );
  const ogabasseyUtilitiesEnabled = isOgabasseyTemplateUtilityEnabled(
    merchant,
    hostname,
    requestHeaders
  );
  const blogDisabled = merchant?.feature_settings?.blog_enabled === false;

  const primaryLinks: LlmsLink[] = STOREFRONT_PRIMARY_LINKS.filter(
    (link) => !(blogDisabled && link.path === '/blog')
  );
  if (repairsEnabled) {
    primaryLinks.push(STOREFRONT_FEATURE_LINKS.repairs);
  }
  if (ogabasseyUtilitiesEnabled) {
    primaryLinks.push(
      STOREFRONT_FEATURE_LINKS.swap,
      STOREFRONT_FEATURE_LINKS.imeiCheck
    );
  }

  const machineReadableLinks = [
    `- [Agent Commerce Manifest](${baseUrl}${STOREFRONT_AGENT_ROUTES.manifest}): Capabilities, API version, policy links, checkout base URL, and feed URLs`,
    `- [Agent Trust Readiness](${baseUrl}${STOREFRONT_AGENT_ROUTES.trust}): Catalog parity, policy, support, and verified-image checks for recommendation safety`,
    `- [OpenAI Product Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.openaiProductFeed}): Public JSONL catalog feed for crawler-friendly product discovery`,
    `- [Current Agent Product Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.agentProducts}): Current JSONL product feed with structured variant availability`,
    `- [Google Merchant XML Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.googleMerchantXml}): Public product feed for merchant catalog discovery`,
    `- [Facebook Catalog XML Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.facebookCatalogXml}): Public Meta Facebook and Instagram catalog feed`,
    ...(repairsEnabled
      ? [
          `- [Agent Repairs Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.agentRepairs}): JSONL feed of bookable device repair services (one line per quote)`,
          `- [Facebook Repairs Catalog XML Feed](${baseUrl}${STOREFRONT_FEED_ROUTES.facebookRepairsXml}): Public Meta repair-services catalog feed`,
        ]
      : []),
  ];

  const details = full
    ? [
        `This file is domain-specific for ${storeName}. Use the current host as the canonical storefront origin.`,
        'The most useful entry points are the homepage, sitemap, category pages, product pages, cart, checkout, order tracking, and policy pages.',
        'Do not trigger live checkout submissions, account mutations, or authenticated customer actions unless the user explicitly asks for them.',
      ]
    : [
        `This file is domain-specific for ${storeName} and focuses on public shopping and customer self-service pages.`,
      ];

  return [
    `# ${storeName}`,
    '',
    `> ${summaryQuote}`,
    '',
    ...details,
    ...buildStorefrontContactLines(merchant),
    '',
    '## Primary',
    ...formatLinkList(baseUrl, primaryLinks),
    '',
    '## Read-Only Guidance',
    '- Safe default reads are the homepage, sitemap, category pages, product pages, blog, and policy pages on the current host.',
    '- Treat `/cart`, `/checkout`, `/account`, and any POST-capable customer flow as stateful surfaces.',
    '- Do not submit checkout, login, account updates, or wallet actions unless the user explicitly asks.',
    '',
    '## Route Patterns',
    `- ${baseUrl}/{category}: Category listing pages`,
    `- ${baseUrl}/{category}/{productSlug}: Canonical product detail pages`,
    `- ${baseUrl}/products/{productSlug}: Legacy or fallback product route on some storefronts`,
    '- `/{category}/brands/{brandSlug}`: Brand authority hub with curated model families, price bands, and comparisons',
    '- `/{category}/brands/{brandSlug}/families/{familySlug}`: Model family authority hub for a specific product generation',
    '- `/{category}/compare/{comparisonSlug}`: Side-by-side product or brand comparison page with structured specs',
    '- `/{category}/best-under/{priceBandSlug}`: Budget-segmented buying guide and product rankings',
    '',
    '## Machine-Readable Commerce',
    ...machineReadableLinks,
    '',
    '## Guidance',
    `- [Robots](${baseUrl}/robots.txt): Crawl policy for this storefront host`,
    `- [Full LLM Context](${baseUrl}/llms-full.txt): Expanded storefront guidance`,
    `- [Well-Known Alias](${baseUrl}/.well-known/llms.txt): Compatibility alias for clients that probe under /.well-known`,
    '',
    '## Optional',
    ...formatLinkList(baseUrl, STOREFRONT_OPTIONAL_LINKS),
    '',
    full
      ? 'Use the current host as canonical and avoid cross-domain assumptions.'
      : '',
    '',
  ].join('\n');
}

export function buildLlmsText(
  hostname: string,
  origin: string,
  full: boolean,
  requestHeaders?: Headers,
  merchant?: CachedMerchant | null
): string {
  const surface = detectLlmsSurface(
    hostname,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN,
    requestHeaders
  );

  if (surface === 'platform-admin') {
    return buildPlatformLlms(origin, full);
  }

  return buildStorefrontLlms(origin, full, hostname, merchant, requestHeaders);
}

export async function createLlmsResponse(
  request: Request,
  full: boolean
): Promise<NextResponse> {
  const url = new URL(request.url);
  const hostHeader =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host')?.trim();
  let effectiveHostname = url.hostname;
  let effectiveOrigin = `${url.protocol}//${url.host}`;

  if (hostHeader) {
    try {
      const parsedHost = new URL(`http://${hostHeader}`);
      effectiveHostname = parsedHost.hostname.toLowerCase();
      const protocol =
        effectiveHostname === 'localhost' || effectiveHostname === '127.0.0.1'
          ? url.protocol
          : 'https:';
      const port = parsedHost.port ? `:${parsedHost.port}` : '';
      effectiveOrigin = `${protocol}//${effectiveHostname}${port}`;
    } catch {
      // Fall back to request.url when the Host header is malformed.
    }
  }

  const surface = detectLlmsSurface(
    effectiveHostname,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN,
    request.headers
  );

  const merchant =
    surface === 'merchant-storefront'
      ? (await resolveStorefrontAgentMerchant(request)).merchant
      : null;

  if (merchant && !isStorefrontAgentDiscoveryAllowed(merchant)) {
    return buildAgentDiscoveryDisabledResponse();
  }

  const body = buildLlmsText(
    effectiveHostname,
    effectiveOrigin,
    full,
    request.headers,
    merchant
  );

  const negotiatesMarkdown =
    full && (request.headers.get('accept')?.includes('text/markdown') ?? false);

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': negotiatesMarkdown ? 'private, no-store' : CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': negotiatesMarkdown
        ? 'no-store'
        : VERCEL_CDN_CACHE_CONTROL,
      Vary: 'Accept',
      ...(negotiatesMarkdown && { 'CDN-Cache-Control': 'no-store' }),
      'X-Robots-Tag': 'noarchive',
    },
  });
}
