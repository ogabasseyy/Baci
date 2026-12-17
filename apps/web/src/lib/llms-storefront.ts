import {
  type LlmsLink,
  STOREFRONT_FEATURE_LINKS,
  STOREFRONT_OPTIONAL_LINKS,
  STOREFRONT_PRIMARY_LINKS,
} from '@/config/llms-links';
import { STOREFRONT_AGENT_ROUTES } from '@/config/storefront-agent-routes';
import { STOREFRONT_FEED_ROUTES } from '@/config/storefront-feed-routes';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { isOgabasseyAgentHostname } from '@/lib/agentic/resolve-storefront-agent-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import { normalizeGooglePlaceId } from '@/lib/google-place-id-normalization';
import { sanitizeMarkdownText } from '@/lib/llms-markdown-sanitize';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import { resolveStorefrontLlmsSummary } from '@/lib/storefront-brand-settings';

export function formatLlmsLinkList(
  baseUrl: string,
  links: readonly LlmsLink[]
): string[] {
  return links.map(
    ({ title, path, note }) => `- [${title}](${baseUrl}${path}): ${note}`
  );
}

function isOgabasseyFallbackRequest(
  hostname: string,
  _requestHeaders?: Headers
): boolean {
  return isOgabasseyAgentHostname(hostname);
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

/**
 * Emits only dedicated public support contact details and storefront address —
 * never falls back to personal merchant account `email` or `phone`.
 */
function buildStorefrontContactLines(
  merchant: CachedMerchant | null | undefined
): string[] {
  if (!merchant) {
    return [];
  }

  const supportEmail = sanitizeMarkdownText(merchant.support_email?.trim());
  const supportPhone = sanitizeMarkdownText(merchant.support_phone?.trim());
  const address = sanitizeMarkdownText(merchant.business_address?.trim());
  const rawGooglePlaceId = merchant.feature_settings?.google_place_id;
  const googlePlaceId =
    merchant.feature_settings?.google_reviews_enabled &&
    typeof rawGooglePlaceId === 'string'
      ? normalizeGooglePlaceId(rawGooglePlaceId)
      : undefined;
  const googleMapsReviewsUrl = googlePlaceId
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(merchant.business_name?.trim() || 'Store')}&query_place_id=${encodeURIComponent(googlePlaceId)}`
    : '';

  const lines = [
    supportEmail ? `- Support email: ${supportEmail}` : '',
    supportPhone ? `- Support phone: ${supportPhone}` : '',
    address ? `- Address: ${address}` : '',
    googleMapsReviewsUrl
      ? `- Public customer reviews (Google Maps): ${googleMapsReviewsUrl}`
      : '',
  ].filter(Boolean);

  return lines.length > 0 ? ['', '## Support & Contact', ...lines] : [];
}

export function buildStorefrontLlms(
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
      STOREFRONT_FEATURE_LINKS.imeiCheck,
      STOREFRONT_FEATURE_LINKS.business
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
    ...formatLlmsLinkList(baseUrl, primaryLinks),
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
    ...formatLlmsLinkList(baseUrl, STOREFRONT_OPTIONAL_LINKS),
    '',
    full
      ? 'Use the current host as canonical and avoid cross-domain assumptions.'
      : '',
    '',
  ].join('\n');
}
