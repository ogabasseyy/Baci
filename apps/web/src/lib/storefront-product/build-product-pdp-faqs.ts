import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { isExplicitlyTrackedVariantStock } from '@/lib/is-explicitly-tracked-variant-stock';
import { isPublicVariantPurchasable } from '@/lib/is-public-variant-purchasable';
import { getNormalizedVariantAttribute } from '@/lib/product-schema-attribute';
import { getEffectiveStock } from '@/lib/product-stock';
import type { Product } from '@/lib/products';
import type { FAQItem } from '@/lib/seo-utils';
import {
  appendCountryContext,
  getCountryShoppingContext,
} from '@/lib/storefront-localization';
import { buildProductPriceSeoCopy } from '@/lib/storefront-product-price-seo';
import { getSeoProductName } from '@/lib/storefront-product-slug-disambiguation';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

export interface ProductVariantPriceRow {
  label: string;
  condition?: string;
  priceText: string;
  inStock: boolean;
}

export interface ProductPdpFaqContent {
  priceRows: ProductVariantPriceRow[];
  faqs: FAQItem[];
}

const MAX_PRICE_MATRIX_ROWS = 12;

const CONDITION_DISPLAY: Record<string, string> = {
  new: 'Brand New',
  used: 'Used',
  uk_used: 'UK Used',
  foreign_used: 'Foreign Used',
  pre_owned: 'Pre-Owned',
  like_new: 'Like New',
  open_box: 'Open Box',
  refurbished: 'Refurbished',
};

function normalizeConditionToken(condition?: string | null): string {
  if (!condition) return '';
  return condition
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function formatConditionLabel(condition?: string | null): string | undefined {
  const normalized = normalizeConditionToken(condition);
  if (!normalized) return undefined;
  const mapped = CONDITION_DISPLAY[normalized];
  if (mapped) return mapped;

  return normalized
    .split('_')
    .filter(Boolean)
    .map((word) =>
      word.length <= 2
        ? word.toUpperCase()
        : `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`
    )
    .join(' ');
}

function formatWholeCurrency(price: number, currency: string): string {
  const normalizedCurrency = currency.trim().toUpperCase();
  const isNgn = normalizedCurrency === 'NGN';
  const amount = isNgn ? Math.round(price) : price;
  return formatDisplayCurrency(amount, normalizedCurrency, {
    ...(isNgn ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  });
}

function isVariantRowPurchasable(
  product: Product,
  variant: NonNullable<Product['variants']>[number]
): boolean {
  if (isExplicitlyTrackedVariantStock(variant)) {
    return isPublicVariantPurchasable(product, variant);
  }
  if (product.manage_stock === false) {
    return true;
  }
  if (variant.stock_quantity === undefined) {
    return true;
  }
  if (variant.stock_quantity === null) {
    const parentStock = product.stock_quantity ?? product.stock;
    return parentStock === undefined || parentStock === null
      ? true
      : getEffectiveStock(product) > 0;
  }
  return variant.stock_quantity > 0;
}

function buildVariantRows(
  product: Product,
  currency: string
): ProductVariantPriceRow[] {
  const rowMap = new Map<
    string,
    { label: string; condition?: string; price: number; inStock: boolean }
  >();

  const advertisedVariants = filterDefaultAdvertisedVariants(
    product.variants ?? [],
    product
  );

  for (const variant of advertisedVariants) {
    const rawPrice = variant.price_override ?? product.price;
    if (
      typeof rawPrice !== 'number' ||
      !Number.isFinite(rawPrice) ||
      rawPrice <= 0
    ) {
      continue;
    }

    if (!isVariantRowPurchasable(product, variant)) {
      continue;
    }

    const storage = getNormalizedVariantAttribute(variant.attributes, [
      'storage',
    ]);
    const ram = getNormalizedVariantAttribute(variant.attributes, ['ram']);
    const sim = getNormalizedVariantAttribute(variant.attributes, [
      'sim_type',
      'sim type',
    ]);
    const rawCondition = variant.condition ?? product.condition;
    const condition = formatConditionLabel(rawCondition);
    const conditionKey = normalizeConditionToken(rawCondition);

    const specParts = [ram, storage, sim].filter(Boolean);
    const label =
      specParts.length > 0
        ? specParts.join(' / ')
        : condition || getSeoProductName(product);

    const key = `${label.toLowerCase()}::${conditionKey}`;
    const existing = rowMap.get(key);
    if (!existing || rawPrice < existing.price) {
      rowMap.set(key, {
        label,
        condition,
        price: rawPrice,
        inStock: true,
      });
    }
  }

  for (const offer of product.offers ?? []) {
    const offerStatus =
      'status' in offer && typeof offer.status === 'string'
        ? offer.status
        : undefined;
    if (offerStatus && offerStatus !== 'active') continue;
    if (
      typeof offer.price !== 'number' ||
      !Number.isFinite(offer.price) ||
      offer.price <= 0
    ) {
      continue;
    }
    const inStock =
      product.manage_stock === false ||
      offer.stock_quantity === undefined ||
      offer.stock_quantity === null ||
      offer.stock_quantity > 0;
    if (!inStock) continue;

    const condition = formatConditionLabel(offer.condition);
    const conditionKey = normalizeConditionToken(offer.condition);
    const label = condition || 'Standard Option';
    const key = `${label.toLowerCase()}::${conditionKey}`;
    const existing = rowMap.get(key);
    if (!existing || offer.price < existing.price) {
      rowMap.set(key, {
        label,
        condition,
        price: offer.price,
        inStock: true,
      });
    }
  }

  return [...rowMap.values()]
    .sort((a, b) => a.price - b.price)
    .slice(0, MAX_PRICE_MATRIX_ROWS)
    .map((row) => ({
      label: row.label,
      ...(row.condition ? { condition: row.condition } : {}),
      priceText: formatWholeCurrency(row.price, currency),
      inStock: row.inStock,
    }));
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
  const priceRows = buildVariantRows(product, currency);
  const faqs: FAQItem[] = [];

  const priceQuestion = `${appendCountryContext(
    `How much is ${productName}`,
    countryContext
  )}?`;
  if (priceSeoCopy.range && priceSeoCopy.priceText) {
    const minFormatted = formatWholeCurrency(priceSeoCopy.range.min, currency);
    const maxFormatted = formatWholeCurrency(priceSeoCopy.range.max, currency);
    const rangeAnswer =
      priceSeoCopy.range.hasRange && minFormatted !== maxFormatted
        ? `The ${productName} starts from ${minFormatted} and goes up to ${maxFormatted} on ${merchantDisplayName}, depending on storage, RAM, and condition.`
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
