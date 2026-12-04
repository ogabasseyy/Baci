import { metaRepairFeed } from '@/config/meta-repair-feed';
import { getProductSeoMoneyCandidates } from '@/lib/get-product-seo-money-candidates';
import { normalizeCurrencyCode } from '@/lib/payments/normalize-currency-code';
import { buildRepairQuoteFeedLink } from '@/lib/storefront-repairs/repair-quote-link';
import type { RepairFeedItem } from '@/lib/storefront-repairs/repairs-feed-data';
import { escapeXml } from '@/lib/xml-utils';

export interface RepairsFeedMerchant {
  business_name: string;
  payout_currency?: string | null;
  logo_url?: string | null;
}

function limitText(value: string, limit: number): string {
  return Array.from(value).slice(0, Math.max(0, limit)).join('').trimEnd();
}

function limitTitlePart(value: string, limit: number): string {
  const characters = Array.from(value);
  if (characters.length <= limit || limit <= 1) {
    return limitText(value, limit);
  }
  // Preserve suffixes such as “Pro Max” and “(Grade A)”.
  const startLength = Math.ceil((limit - 1) / 2);
  const endLength = limit - 1 - startLength;
  return `${characters.slice(0, startLength).join('')}…${characters.slice(characters.length - endLength).join('')}`;
}

function buildItemTitle(item: RepairFeedItem): string {
  const { titleMax, deviceTitleReserve, gradeSeparator } = metaRepairFeed;
  const device = [item.deviceBrand, item.deviceModel]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' ');
  const service = item.serviceTypeName.trim();
  const quality = item.partQuality?.trim() || '';
  const offer = [service, quality].filter(Boolean).join(gradeSeparator);
  const title = [device, offer].filter(Boolean).join(' ');
  if (Array.from(title).length <= titleMax) {
    return title;
  }

  const deviceSpace = device
    ? Math.min(Array.from(device).length, deviceTitleReserve) + 1
    : 0;
  const offerBudget = titleMax - deviceSpace;
  const serviceBudget =
    service && quality ? Math.floor(offerBudget / 2) : offerBudget;
  const serviceTitle = limitTitlePart(service, serviceBudget);
  const gradeBudget =
    offerBudget -
    Array.from(serviceTitle).length -
    (serviceTitle && quality ? gradeSeparator.length : 0);
  const offerTitle = [serviceTitle, limitTitlePart(quality, gradeBudget)]
    .filter(Boolean)
    .join(gradeSeparator);
  const deviceBudget =
    titleMax - Array.from(offerTitle).length - (offerTitle ? 1 : 0);
  return [limitTitlePart(device, deviceBudget), offerTitle]
    .filter(Boolean)
    .join(' ');
}

function hasStartingPriceNotice(
  description: string,
  price: number,
  currency: string
): boolean {
  if (/\bstarting prices?\b/i.test(description)) {
    return true;
  }

  return getProductSeoMoneyCandidates(description).some((candidate) => {
    if (
      candidate.amount !== price ||
      (candidate.marker && !candidate.currencies.includes(currency))
    ) {
      return false;
    }
    // A bare number before a colon may be a time, as in “starting at 9:00”.
    if (!candidate.marker && /^:\d/.test(description.slice(candidate.end))) {
      return false;
    }
    const prefix = description.slice(0, candidate.start);
    return /\b(?:starting (?:at|from)|prices? starts? at|from)\s+$/i.test(
      prefix
    );
  });
}

function buildItemDescription(
  item: RepairFeedItem,
  merchantName: string,
  currency: string
): string {
  const description = limitText(
    item.description?.trim() || `${buildItemTitle(item)} from ${merchantName}.`,
    metaRepairFeed.descriptionMax
  );
  const listingDescription =
    item.isFromPrice &&
    !hasStartingPriceNotice(description, item.price, currency)
      ? `Starting price. Final quote is confirmed after inspection. ${description}`
      : description;
  const paddedDescription =
    Array.from(listingDescription).length < metaRepairFeed.descriptionMin
      ? `${listingDescription} View repair details and book online.`
      : listingDescription;
  return limitText(paddedDescription, metaRepairFeed.descriptionMax);
}

function resolveItemImage(
  item: RepairFeedItem,
  fallbackImageUrl: string | null
): string | null {
  return item.productImageUrl || item.deviceImageUrl || fallbackImageUrl;
}

function buildItemXml(args: {
  currency: string;
  imageUrl: string;
  item: RepairFeedItem;
  link: string;
  merchantName: string;
}): string {
  const { currency, imageUrl, item, link, merchantName } = args;
  const brandLabel = limitText(
    item.deviceBrand.trim(),
    metaRepairFeed.customLabelMax
  );
  const serviceLabel = limitText(
    item.serviceTypeName.trim(),
    metaRepairFeed.customLabelMax
  );

  const lines = [
    `        <g:id>${escapeXml(item.quoteId)}</g:id>`,
    `        <g:title>${escapeXml(buildItemTitle(item))}</g:title>`,
    `        <g:description>${escapeXml(buildItemDescription(item, merchantName, currency))}</g:description>`,
    // Repair slots are always bookable — there is no inventory concept for a
    // service quote, unlike physical product stock.
    '        <g:availability>in stock</g:availability>',
    `        <g:price>${item.price.toFixed(2)} ${currency}</g:price>`,
    `        <g:link>${escapeXml(link)}</g:link>`,
    `        <g:image_link>${escapeXml(imageUrl)}</g:image_link>`,
    `        <g:brand>${escapeXml(merchantName)}</g:brand>`,
    // Use Meta's numbered custom labels for the brand and service dimensions.
    ...(brandLabel
      ? [
          `        <g:custom_label_0>${escapeXml(brandLabel)}</g:custom_label_0>`,
        ]
      : []),
    ...(serviceLabel
      ? [
          `        <g:custom_label_1>${escapeXml(serviceLabel)}</g:custom_label_1>`,
        ]
      : []),
    '        <g:condition>new</g:condition>',
    `        <g:product_type>${escapeXml(metaRepairFeed.productType)}</g:product_type>`,
    `        <g:google_product_category>${escapeXml(metaRepairFeed.googleProductCategory)}</g:google_product_category>`,
  ];

  return `    <item>\n${lines.join('\n')}\n    </item>`;
}

/**
 * Builds a Meta (Facebook/Instagram) Commerce Manager-compatible RSS/XML
 * catalog feed, one `<item>` per active repair quote. Part grades are
 * independently bookable offers with their own prices and landing anchors, so
 * each gets its own catalog card. Mirrors
 * `generateFacebookCatalogFeed` (the product feed) structurally.
 */
export function generateRepairsFacebookFeed(
  items: RepairFeedItem[],
  merchant: RepairsFeedMerchant,
  baseUrl: string
): string {
  const currency = normalizeCurrencyCode(merchant.payout_currency) || 'NGN';
  const brandName = merchant.business_name;
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');
  const fallbackImageUrl = merchant.logo_url || null;

  const xmlItems = items
    .map((item) => {
      const imageUrl = resolveItemImage(item, fallbackImageUrl);
      if (!imageUrl) {
        return null;
      }

      return buildItemXml({
        currency,
        imageUrl,
        item,
        link: buildRepairQuoteFeedLink(
          normalizedBaseUrl,
          item.deviceSlug,
          item.quoteId,
          'facebook'
        ),
        merchantName: brandName,
      });
    })
    .filter(Boolean)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${escapeXml(brandName)} - Repairs Catalog Feed</title>
    <link>${escapeXml(normalizedBaseUrl)}</link>
    <description>Device repair services catalog for ${escapeXml(brandName)}</description>
${xmlItems}
  </channel>
</rss>`;
}
