import { metaRepairFeed } from '@/config/meta-repair-feed';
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
  const serviceTitle = limitText(service, serviceBudget);
  const gradeBudget =
    offerBudget -
    Array.from(serviceTitle).length -
    (serviceTitle && quality ? gradeSeparator.length : 0);
  const offerTitle = [serviceTitle, limitText(quality, gradeBudget)]
    .filter(Boolean)
    .join(gradeSeparator);
  const deviceBudget =
    titleMax - Array.from(offerTitle).length - (offerTitle ? 1 : 0);
  return [limitText(device, deviceBudget), offerTitle]
    .filter(Boolean)
    .join(' ');
}

function hasStartingPriceNotice(
  description: string,
  price: number,
  currencyMarkers: ReadonlySet<string>
): boolean {
  if (/\bstarting prices?\b/i.test(description)) {
    return true;
  }

  const amounts = description.matchAll(
    /\b(?:starting (?:at|from)|prices? (?:starts? (?:at|from)|from)|from)\s+(\p{Sc}|naira|[a-z]{1,3})?\s*(\d+(?:[.,]\d+)*)(?![\w:]|[.,]\d)(?:\s*(\p{Sc}|naira\b|[a-z]{3}\b))?/giu
  );
  return Array.from(amounts).some(([, prefix, amount, suffix]) => {
    // Ordinary words after the amount can match the optional suffix group.
    const marker =
      prefix ||
      (suffix && /^(?:\p{Sc}|[A-Z]{3}|naira)$/u.test(suffix)
        ? suffix
        : undefined);
    if (marker && !currencyMarkers.has(marker.toUpperCase())) {
      return false;
    }
    const usesDecimalComma = /,\d{1,2}$/.test(amount);
    const usesPeriodGrouping = /^\d{1,3}(?:\.\d{3})+$/.test(amount);
    const normalized = usesDecimalComma
      ? amount.replaceAll('.', '').replace(',', '.')
      : usesPeriodGrouping
        ? amount.replaceAll('.', '')
        : amount.replaceAll(',', '');
    return Number(normalized) === price;
  });
}

function buildItemDescription(
  item: RepairFeedItem,
  merchantName: string,
  currencyMarkers: ReadonlySet<string>
): string {
  const description = limitText(
    item.description?.trim() || `${buildItemTitle(item)} from ${merchantName}.`,
    metaRepairFeed.descriptionMax
  );
  const listingDescription =
    item.isFromPrice &&
    !hasStartingPriceNotice(description, item.price, currencyMarkers)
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
  currencyMarkers: ReadonlySet<string>;
  imageUrl: string;
  item: RepairFeedItem;
  link: string;
  merchantName: string;
}): string {
  const { currency, currencyMarkers, imageUrl, item, link, merchantName } =
    args;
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
    `        <g:description>${escapeXml(buildItemDescription(item, merchantName, currencyMarkers))}</g:description>`,
    // Repair slots are always bookable — there is no inventory concept for a
    // service quote, unlike physical product stock.
    '        <g:availability>in stock</g:availability>',
    `        <g:price>${item.price.toFixed(2)} ${currency}</g:price>`,
    `        <g:link>${escapeXml(link)}</g:link>`,
    `        <g:image_link>${escapeXml(imageUrl)}</g:image_link>`,
    `        <g:brand>${escapeXml(merchantName)}</g:brand>`,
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
  const currency = merchant.payout_currency?.trim().toUpperCase() || 'NGN';
  const currencyMarkers = new Set([currency]);
  if (/^[A-Z]{3}$/.test(currency)) {
    const formatter = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    });
    const symbol = formatter
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value;
    if (symbol) currencyMarkers.add(symbol.toUpperCase());
  }
  if (currency === 'NGN') {
    currencyMarkers.add('N');
    currencyMarkers.add('NAIRA');
  }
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
        currencyMarkers,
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
