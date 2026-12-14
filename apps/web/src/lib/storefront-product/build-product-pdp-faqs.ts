import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import type { Product } from '@/lib/products';
import type { FAQItem } from '@/lib/seo-utils';
import {
  appendCountryContext,
  getCountryShoppingContext,
} from '@/lib/storefront-localization';
import { buildProductPriceSeoCopy } from '@/lib/storefront-product-price-seo';
import { getSeoProductName } from '@/lib/storefront-product-slug-disambiguation';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  buildProductVariantPriceRows,
  formatWholeCurrency,
  isVariantRowPurchasable,
  type ProductVariantPriceRow,
} from './build-product-variant-price-rows';

export type { ProductVariantPriceRow } from './build-product-variant-price-rows';

const IDENTIFIER_ATTRIBUTE_KEYS = new Set([
  'gtin',
  'mpn',
  'ean',
  'upc',
  'isbn',
  'barcode',
  'sku',
]);

const ACRONYM_DRIVER_TOKENS: Record<string, string> = {
  cpu: 'CPU',
  gpu: 'GPU',
  ram: 'RAM',
  sim: 'SIM',
  ssd: 'SSD',
};

const PRIORITY_DRIVER_ORDER = ['storage', 'RAM', 'SIM type'];

function formatDriverAxisLabel(normalizedKey: string): string {
  if (normalizedKey === 'colour') {
    return 'color';
  }
  return normalizedKey
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => ACRONYM_DRIVER_TOKENS[token] ?? token)
    .join(' ');
}

function formatDriverList(drivers: readonly string[]): string {
  if (drivers.length === 0) {
    return 'the selected configuration';
  }
  if (drivers.length === 1) {
    return drivers[0] ?? 'the selected configuration';
  }
  if (drivers.length === 2) {
    return `${drivers[0]} and ${drivers[1]}`;
  }
  return `${drivers.slice(0, -1).join(', ')}, and ${drivers.at(-1)}`;
}

function resolvePriceRangeDriversPhrase(
  product: Product,
  priceRows: readonly ProductVariantPriceRow[],
  currency: string
): string {
  const pricesByAxisValue = new Map<string, Map<string, Set<string>>>();
  const advertisedVariants = filterDefaultAdvertisedVariants(
    product.variants ?? [],
    product
  );

  for (const variant of advertisedVariants) {
    const rawPrice = variant.price_override ?? product.price;
    if (
      typeof rawPrice !== 'number' ||
      !Number.isFinite(rawPrice) ||
      rawPrice <= 0 ||
      !isVariantRowPurchasable(product, variant)
    ) {
      continue;
    }
    const priceKey = formatWholeCurrency(rawPrice, currency);

    for (const [rawKey, rawValue] of Object.entries(variant.attributes ?? {})) {
      const normalizedKey = rawKey.trim().toLowerCase();
      if (
        !normalizedKey ||
        IDENTIFIER_ATTRIBUTE_KEYS.has(normalizedKey) ||
        typeof rawValue !== 'string' ||
        rawValue.trim().length === 0
      ) {
        continue;
      }
      const axisLabel = formatDriverAxisLabel(normalizedKey);
      const axisValues =
        pricesByAxisValue.get(axisLabel) ?? new Map<string, Set<string>>();
      const valueKey = rawValue.trim().toLowerCase();
      const valuePrices = axisValues.get(valueKey) ?? new Set<string>();
      valuePrices.add(priceKey);
      axisValues.set(valueKey, valuePrices);
      pricesByAxisValue.set(axisLabel, axisValues);
    }
  }

  const attributeDrivers = [...pricesByAxisValue.entries()]
    .filter(([, axisValues]) => {
      if (axisValues.size < 2) {
        return false;
      }
      const distinctPriceSignatures = new Set(
        [...axisValues.values()].map((prices) => [...prices].sort().join('|'))
      );
      return distinctPriceSignatures.size >= 2;
    })
    .map(([axis]) => axis)
    .sort((left, right) => {
      const leftRank = PRIORITY_DRIVER_ORDER.indexOf(left);
      const rightRank = PRIORITY_DRIVER_ORDER.indexOf(right);
      if (leftRank !== -1 || rightRank !== -1) {
        return (
          (leftRank === -1 ? Number.MAX_SAFE_INTEGER : leftRank) -
          (rightRank === -1 ? Number.MAX_SAFE_INTEGER : rightRank)
        );
      }
      return left.localeCompare(right);
    });

  const distinctConditions = new Set(
    priceRows.map((row) => row.condition?.toLowerCase()).filter(Boolean)
  );
  if (distinctConditions.size >= 2) {
    attributeDrivers.push('condition');
  }

  return formatDriverList(attributeDrivers);
}

export interface ProductPdpFaqContent {
  priceRows: ProductVariantPriceRow[];
  faqs: FAQItem[];
}

/**
 * Builds factual, non-fabricated PDP FAQ items and a scannable variant/condition
 * price matrix from live catalog offers and the merchant trust profile.
 */
export function buildProductPdpFaqContent({
  product,
  merchantDisplayName,
  categoryName,
  currency,
  country,
  trustProfile,
}: {
  product: Product;
  merchantDisplayName: string;
  categoryName: string;
  currency: string;
  country?: string | null;
  trustProfile?: MerchantTrustProfile;
}): ProductPdpFaqContent {
  const productName = getSeoProductName(product);
  const countryContext = getCountryShoppingContext(country);
  const priceSeoCopy = buildProductPriceSeoCopy({
    product,
    merchantDisplayName,
    categoryName,
    currency,
    country,
  });
  const priceRows = buildProductVariantPriceRows(product, currency);
  const faqs: FAQItem[] = [];

  const priceQuestion = `${appendCountryContext(
    `How much is ${productName}`,
    countryContext
  )}?`;
  if (priceSeoCopy.range && priceSeoCopy.priceText) {
    const minFormatted = formatWholeCurrency(priceSeoCopy.range.min, currency);
    const maxFormatted = formatWholeCurrency(priceSeoCopy.range.max, currency);
    const driversPhrase = resolvePriceRangeDriversPhrase(
      product,
      priceRows,
      currency
    );
    const rangeAnswer =
      priceSeoCopy.range.hasRange && minFormatted !== maxFormatted
        ? `The ${productName} starts from ${minFormatted} and goes up to ${maxFormatted} on ${merchantDisplayName}, depending on ${driversPhrase}.`
        : `The ${productName} is priced at ${minFormatted} on ${merchantDisplayName}.`;
    faqs.push({
      question: priceQuestion,
      answer: rangeAnswer,
    });
  }

  if (priceRows.length >= 2) {
    const optionSummary = priceRows
      .slice(0, 6)
      .map((row) =>
        row.condition && row.condition !== row.label
          ? `${row.label} (${row.condition}) at ${row.priceText}`
          : `${row.label} at ${row.priceText}`
      )
      .join('; ');
    faqs.push({
      question: `What variants and conditions of ${productName} are available on ${merchantDisplayName}?`,
      answer: `Available in-stock options include: ${optionSummary}. Select a configuration above to confirm live availability before checkout.`,
    });
  }

  const shippingSummary = trustProfile?.shippingPolicy?.summary?.trim();
  const returnDays = trustProfile?.returnPolicy?.windowDays;
  const warrantySummary = trustProfile?.warrantyPolicy?.summary?.trim();
  const policyParts: string[] = [];
  if (shippingSummary) {
    policyParts.push(shippingSummary);
  }
  if (typeof returnDays === 'number' && returnDays > 0) {
    policyParts.push(
      `Eligible orders are covered by a ${returnDays}-day return window.`
    );
  }
  if (warrantySummary) {
    policyParts.push(warrantySummary);
  }

  if (policyParts.length > 0) {
    faqs.push({
      question: `Does ${merchantDisplayName} offer delivery and warranty on ${productName}?`,
      answer: policyParts.join(' '),
    });
  }

  return {
    priceRows: priceRows.length >= 2 ? priceRows : [],
    faqs,
  };
}
