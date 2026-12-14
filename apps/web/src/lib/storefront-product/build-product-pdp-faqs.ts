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
  type ProductVariantPriceRow,
} from './build-product-variant-price-rows';
import { formatWholeCurrency } from './format-whole-currency';
import { resolvePriceRangeDriversPhrase } from './resolve-price-range-drivers-phrase';

export type { ProductVariantPriceRow } from './build-product-variant-price-rows';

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
    const availabilityLead = priceRows.every((row) => row.inStock)
      ? 'Available in-stock options include'
      : 'Available options include';
    faqs.push({
      question: `What variants and conditions of ${productName} are available on ${merchantDisplayName}?`,
      answer: `${availabilityLead}: ${optionSummary}. Select a configuration above to confirm live availability before checkout.`,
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
