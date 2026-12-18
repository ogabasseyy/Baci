import type { CachedMerchant } from '@/lib/cached-data';
import { sanitizeMarkdownText } from '@/lib/llms-markdown-sanitize';
import type { StorefrontFaqSource } from '@/lib/llms-markdown-storefront-faq';
import { normalizeOrigin } from '@/lib/normalize-origin';
import type { MerchantAboutPage } from '@/types/about-page';

const OGABASSEY_TEMPLATE_ABOUT_FALLBACK = {
  story:
    'Operated by Ogabassey Services Limited in Ikeja, Lagos, Ogabassey is a trusted destination for new, open-box, and tested pre-owned smartphones, laptops, gaming consoles, and accessories. Bridging the digital divide with Pay Small Small, trade-in swaps, Ogabassey Repair Service, and pre-purchase IMEI verification.',
  mission:
    'We make it easier to afford the technology you need to learn, create and earn. Premium pre-owned smartphones, laptops and gadgets cost less to get started with. You can also save toward a device or spread payments over time.',
  vision:
    'We want more people to get online and take part in the digital economy. Repairs and trade-ins keep devices in use longer and help reduce electronic waste. Digital receipts help us use less paper along the way.',
  address: 'Lagos, Nigeria',
  values: [
    'Quality First: Every device is rigorously tested to ensure it meets our premium standards.',
    'Customer Obsession: From pre-sales to after-support, we are with you every step.',
    'Accessibility: Competitive pricing and flexible swap options for modern technology.',
  ],
} as const;

/**
 * Public markdown mirrors expose only dedicated storefront support contacts —
 * never fall back to personal account `email` or `phone`.
 */
export function resolvePublicSupportEmail(
  merchant: Pick<CachedMerchant, 'support_email'>
): string {
  return sanitizeMarkdownText(merchant.support_email?.trim());
}

export function resolvePublicSupportPhone(
  merchant: Pick<CachedMerchant, 'support_phone'>
): string {
  return sanitizeMarkdownText(merchant.support_phone?.trim());
}

export function buildMerchantIntro(
  merchant: StorefrontFaqSource,
  origin: string
): string[] {
  const description =
    merchant.site_description ||
    merchant.site_tagline ||
    `Storefront for ${merchant.business_name}.`;
  const phone = resolvePublicSupportPhone(merchant);
  const email = resolvePublicSupportEmail(merchant);

  return [
    `# ${sanitizeMarkdownText(merchant.business_name)}`,
    '',
    `> ${sanitizeMarkdownText(description)}`,
    '',
    '## Storefront Summary',
    `- Business type: ${sanitizeMarkdownText(merchant.business_type || 'Not specified')}`,
    `- Canonical host: ${origin}`,
    phone ? `- Phone: ${phone}` : '',
    email ? `- Email: ${email}` : '',
    '',
  ].filter(Boolean);
}

export function buildStorefrontAboutMarkdown(
  merchant: CachedMerchant,
  origin: string
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const aboutPage: Partial<MerchantAboutPage> = merchant.about_page || {};
  const isOgabasseySlug = merchant.slug?.trim().toLowerCase() === 'ogabassey';

  const story =
    aboutPage.story?.trim() ||
    merchant.pages?.about?.trim() ||
    (isOgabasseySlug ? OGABASSEY_TEMPLATE_ABOUT_FALLBACK.story : '') ||
    merchant.site_description?.trim() ||
    merchant.site_tagline?.trim() ||
    `About ${merchant.business_name}`;

  const mission =
    aboutPage.mission?.trim() ||
    (isOgabasseySlug ? OGABASSEY_TEMPLATE_ABOUT_FALLBACK.mission : '');

  const vision =
    aboutPage.vision?.trim() ||
    (isOgabasseySlug ? OGABASSEY_TEMPLATE_ABOUT_FALLBACK.vision : '');

  const address =
    merchant.business_address?.trim() ||
    (isOgabasseySlug ? OGABASSEY_TEMPLATE_ABOUT_FALLBACK.address : '');

  const rawValues =
    aboutPage.values && aboutPage.values.length > 0
      ? aboutPage.values
      : isOgabasseySlug
        ? [...OGABASSEY_TEMPLATE_ABOUT_FALLBACK.values]
        : [];
  const values = rawValues.map((value) => `- ${sanitizeMarkdownText(value)}`);

  const factLines = [
    address ? `- Location: ${sanitizeMarkdownText(address)}` : '',
    aboutPage.founded_year
      ? `- Founded: ${sanitizeMarkdownText(String(aboutPage.founded_year))}`
      : '',
    merchant.legal_entity_name?.trim()
      ? `- Legal entity: ${sanitizeMarkdownText(merchant.legal_entity_name)}`
      : '',
  ].filter(Boolean);

  return [
    ...buildMerchantIntro(merchant, normalizedOrigin),
    '# About',
    '',
    sanitizeMarkdownText(story),
    '',
    mission ? `## Mission\n${sanitizeMarkdownText(mission)}\n` : '',
    vision ? `## Vision\n${sanitizeMarkdownText(vision)}\n` : '',
    values.length > 0 ? '## Values' : '',
    ...values,
    factLines.length > 0 ? '\n## Store Facts' : '',
    ...factLines,
    '',
  ]
    .filter(Boolean)
    .join('\n');
}
