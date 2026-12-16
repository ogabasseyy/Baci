import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { CachedMerchant } from '@/lib/cached-data';
import { sanitizeMarkdownText } from '@/lib/llms-markdown-sanitize';
import {
  buildMerchantIntro,
  buildStorefrontAboutMarkdown,
  resolvePublicSupportEmail,
  resolvePublicSupportPhone,
} from '@/lib/llms-markdown-storefront-about';
import {
  getStorefrontFaqItems,
  type StorefrontFaqSource,
} from '@/lib/llms-markdown-storefront-faq';
import { buildProductKeySpecsSection } from '@/lib/llms-product-specs-markdown';
import { normalizeOrigin } from '@/lib/normalize-origin';
import { normalizeProduct, type RawDbProduct } from '@/lib/normalize-product';
import { isRepairsCatalogEnabled } from '@/lib/repairs/repairs-feature';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';
import {
  buildMerchantTrustProfile,
  hasPublishableReturnsPolicy,
  hasPublishableWarrantyPolicy,
} from '@/lib/storefront-trust/build-merchant-trust-profile';

export { buildStorefrontAboutMarkdown };

const MAX_PRODUCTS_IN_CATEGORY_MARKDOWN = 24;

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
  const isOgabasseyTemplate = merchant.template_id === OGABASSEY_TEMPLATE_ID;
  const trustProfile = buildMerchantTrustProfile(merchant, normalizedOrigin);
  const repairsEnabled =
    isOgabasseyTemplate ||
    isRepairsCatalogEnabled({
      businessType: merchant.business_type,
      repairsCatalogEnabled: merchant.feature_settings?.repairs_catalog_enabled,
    });

  return [
    ...buildMerchantIntro(merchant, normalizedOrigin),
    '## Primary Routes',
    `- ${normalizedOrigin}/sitemap.xml`,
    `- ${normalizedOrigin}/cart`,
    `- ${normalizedOrigin}/checkout`,
    `- ${normalizedOrigin}/track-order`,
    repairsEnabled
      ? `- ${normalizedOrigin}/repairs (Device repairs, diagnostics, and upfront quotes)`
      : '',
    isOgabasseyTemplate
      ? `- ${normalizedOrigin}/swap (Device trade-in and upgrade valuation)`
      : '',
    isOgabasseyTemplate
      ? `- ${normalizedOrigin}/imei-check (Pre-purchase phone IMEI verification and blacklist safety check)`
      : '',
    isOgabasseyTemplate
      ? `- ${normalizedOrigin}/business (Corporate device buyback and business fleet repair enquiries)`
      : '',
    merchant.pages?.about || merchant.about_page || isOgabasseyTemplate
      ? `- ${normalizedOrigin}/about`
      : '',
    merchant.pages?.contact ||
    resolvePublicSupportEmail(merchant) ||
    resolvePublicSupportPhone(merchant)
      ? `- ${normalizedOrigin}/contact`
      : '',
    hasPublishableWarrantyPolicy(trustProfile)
      ? `- ${normalizedOrigin}/warranty`
      : '',
    hasPublishableReturnsPolicy(trustProfile)
      ? `- ${normalizedOrigin}/returns`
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
