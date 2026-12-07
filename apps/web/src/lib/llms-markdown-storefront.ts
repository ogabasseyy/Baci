import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { CachedMerchant } from '@/lib/cached-data';
import { sanitizeMarkdownText } from '@/lib/llms-markdown-sanitize';
import {
  getStorefrontFaqItems,
  type StorefrontFaqSource,
} from '@/lib/llms-markdown-storefront-faq';
import { buildProductKeySpecsSection } from '@/lib/llms-product-specs-markdown';
import { normalizeOrigin } from '@/lib/normalize-origin';
import { normalizeProduct, type RawDbProduct } from '@/lib/normalize-product';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';
import type { MerchantAboutPage } from '@/types/about-page';

const MAX_PRODUCTS_IN_CATEGORY_MARKDOWN = 24;

const OGABASSEY_TEMPLATE_ABOUT_FALLBACK = {
  story:
    'Your premier destination for high-quality new and pre-owned gadgets. Bridging the digital divide, one device at a time.',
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

function resolvePublicSupportEmail(
  merchant: Pick<CachedMerchant, 'support_email' | 'email'>
): string {
  return sanitizeMarkdownText(
    merchant.support_email?.trim() || merchant.email?.trim()
  );
}

function resolvePublicSupportPhone(
  merchant: Pick<CachedMerchant, 'support_phone' | 'phone'>
): string {
  return sanitizeMarkdownText(
    merchant.support_phone?.trim() || merchant.phone?.trim()
  );
}

function buildMerchantIntro(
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

function getProductMarkdownMirrorUrl(productUrl: string): string {
  return `${productUrl.replace(/\/+$/, '')}.md`;
}

function isRawDbProduct(product: unknown): product is RawDbProduct {
  return (
    product !== null &&
    typeof product === 'object' &&
    typeof (product as RawDbProduct).id === 'string' &&
    typeof (product as RawDbProduct).name === 'string' &&
    typeof (product as RawDbProduct).price === 'number'
  );
}

export function buildStorefrontHomeMarkdown(
  merchant: StorefrontFaqSource,
  origin: string
): string {
  const normalizedOrigin = normalizeOrigin(origin);

  return [
    ...buildMerchantIntro(merchant, normalizedOrigin),
    '## Primary Routes',
    `- ${normalizedOrigin}/sitemap.xml`,
    `- ${normalizedOrigin}/cart`,
    `- ${normalizedOrigin}/checkout`,
    `- ${normalizedOrigin}/track-order`,
    merchant.pages?.about || merchant.about_page
      ? `- ${normalizedOrigin}/about`
      : '',
    merchant.pages?.contact ||
    resolvePublicSupportEmail(merchant) ||
    resolvePublicSupportPhone(merchant)
      ? `- ${normalizedOrigin}/contact`
      : '',
    getStorefrontFaqItems(merchant).length > 0
      ? `- ${normalizedOrigin}/faq`
      : '',
    '',
    '## Route Patterns',
    `- ${normalizedOrigin}/{category}`,
    `- ${normalizedOrigin}/{category}/index.html.md`,
    `- ${normalizedOrigin}/{category}/{productSlug}`,
    `- ${normalizedOrigin}/{category}/{productSlug}.md`,
    `- ${normalizedOrigin}/products/{productSlug}`,
    `- ${normalizedOrigin}/blog/index.html.md`,
    `- ${normalizedOrigin}/blog/{postSlug}.md`,
    '- `/{category}/brands/{brandSlug}`: Brand authority hub with curated model families, price bands, and comparisons',
    '- `/{category}/brands/{brandSlug}/families/{familySlug}`: Model family authority hub for a specific product generation',
    '- `/{category}/compare/{comparisonSlug}`: Side-by-side product or brand comparison page with structured specs',
    '- `/{category}/best-under/{priceBandSlug}`: Budget-segmented buying guide and product rankings',
    '',
    '## Notes',
    '- `/checkout`, `/account`, and wallet or payment flows are stateful.',
    '- Prefer sitemap and product/category pages for public catalog discovery.',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStorefrontAboutMarkdown(
  merchant: CachedMerchant,
  origin: string
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const aboutPage: Partial<MerchantAboutPage> = merchant.about_page || {};
  const isOgabassey =
    merchant.slug === 'ogabassey' ||
    merchant.template_id === OGABASSEY_TEMPLATE_ID;
  const isOgabasseySlug = merchant.slug === 'ogabassey';

  const story =
    aboutPage.story?.trim() ||
    merchant.pages?.about?.trim() ||
    (isOgabassey ? OGABASSEY_TEMPLATE_ABOUT_FALLBACK.story : '') ||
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
      : isOgabassey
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

export function buildStorefrontContactMarkdown(
  merchant: CachedMerchant,
  origin: string
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const phone = resolvePublicSupportPhone(merchant);
  const email = resolvePublicSupportEmail(merchant);
  const address = sanitizeMarkdownText(merchant.business_address);

  return [
    ...buildMerchantIntro(merchant, normalizedOrigin),
    '# Contact',
    '',
    sanitizeMarkdownText(
      merchant.pages?.contact || `Contact ${merchant.business_name}.`
    ),
    '',
    '## Contact Details',
    phone ? `- Phone: ${phone}` : '',
    email ? `- Email: ${email}` : '',
    address ? `- Address: ${address}` : '',
    '',
    `- Contact page: ${normalizedOrigin}/contact`,
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStorefrontFaqMarkdown(
  merchant: StorefrontFaqSource,
  origin: string
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const faqItems = getStorefrontFaqItems(merchant);

  return [
    ...buildMerchantIntro(merchant, normalizedOrigin),
    '# FAQ',
    '',
    ...faqItems.flatMap((item) => [
      `## ${sanitizeMarkdownText(item.question)}`,
      '',
      sanitizeMarkdownText(item.answer),
      '',
    ]),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildCategoryMarkdown(
  merchant: CachedMerchant,
  origin: string,
  categorySlug: string,
  data: {
    isCollection: boolean;
    name?: string;
    fallbackName?: string;
    fallbackDescription?: string;
    products: unknown[];
  }
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const title = data.isCollection
    ? data.name || categorySlug
    : data.fallbackName || categorySlug;
  const description =
    data.fallbackDescription ||
    `Browse ${title} from ${merchant.business_name}.`;
  const merchantCurrency = sanitizeMarkdownText(
    resolveMerchantCurrencyConfig(merchant).code
  );
  // Only the first MAX_PRODUCTS_IN_CATEGORY_MARKDOWN products are rendered, so
  // normalize just those — normalizeProduct over the full uncapped category
  // list was wasted work on this uncached per-request markdown build.
  const eligibleProducts = data.products.filter(isRawDbProduct);
  const products = eligibleProducts
    .slice(0, MAX_PRODUCTS_IN_CATEGORY_MARKDOWN)
    .map((product) => normalizeProduct(product));

  return [
    `# ${sanitizeMarkdownText(title)}`,
    '',
    `> ${sanitizeMarkdownText(description)}`,
    '',
    `- Store: ${sanitizeMarkdownText(merchant.business_name)}`,
    `- Canonical category URL: ${normalizedOrigin}/${categorySlug}`,
    `- Markdown mirror: ${normalizedOrigin}/${categorySlug}/index.html.md`,
    `- Product count in this view: ${eligibleProducts.length}`,
    '',
    '## Products',
    ...products.flatMap((product) => {
      const productUrl = buildAgentProductUrl({
        baseUrl: normalizedOrigin,
        product,
      });

      return [
        `- [${sanitizeMarkdownText(product.name)}](${getProductMarkdownMirrorUrl(productUrl)}): ${product.price} ${merchantCurrency}${product.brand ? `, ${sanitizeMarkdownText(product.brand)}` : ''}`,
      ];
    }),
    '',
  ].join('\n');
}

export function buildProductMarkdown(
  merchant: CachedMerchant,
  origin: string,
  rawProduct: RawDbProduct
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const product = normalizeProduct(rawProduct);
  const productUrl = buildAgentProductUrl({
    baseUrl: normalizedOrigin,
    product,
  });
  const agentAvailability = getStorefrontAgentAvailability({
    manage_stock: coerceStorefrontManageStock(rawProduct.manage_stock),
    stock: rawProduct.stock,
    stock_quantity: rawProduct.stock_quantity,
    low_stock_threshold: rawProduct.low_stock_threshold,
  });
  const currency = sanitizeMarkdownText(
    resolveMerchantCurrencyConfig(merchant).code
  );
  const compareAt =
    product.compare_at_price && product.compare_at_price > product.price
      ? `- Compare at price: ${product.compare_at_price} ${currency}`
      : '';
  const description = product.description || `Buy ${product.name}.`;
  const brand = sanitizeMarkdownText(product.brand);
  const primaryImage = product.images[0]
    ? sanitizeMarkdownText(product.images[0])
    : '';

  return [
    `# ${sanitizeMarkdownText(product.name)}`,
    '',
    `> ${sanitizeMarkdownText(description)}`,
    '',
    ...buildProductKeySpecsSection(product.product_key_specs),
    '## Summary',
    `- Store: ${sanitizeMarkdownText(merchant.business_name)}`,
    `- Category: ${sanitizeMarkdownText(product.category)}`,
    brand ? `- Brand: ${brand}` : '',
    `- Price: ${product.price} ${currency}`,
    compareAt,
    `- Condition: ${sanitizeMarkdownText(product.condition)}`,
    `- Availability: ${agentAvailability.availability}`,
    `- inventory_policy: ${agentAvailability.inventory_policy}`,
    `- is_purchasable: ${String(agentAvailability.is_purchasable)}`,
    `- quantity_available: ${agentAvailability.quantity_available ?? 'untracked'}`,
    `- Canonical product URL: ${productUrl}`,
    `- Markdown mirror: ${getProductMarkdownMirrorUrl(productUrl)}`,
    primaryImage ? `- Primary image: ${primaryImage}` : '',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}
