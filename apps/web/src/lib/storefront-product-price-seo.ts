import {
  getProductPriceRange,
  type ProductPriceRange,
  type ProductPriceSeoProduct,
} from './get-product-price-range';
import {
  normalizeSeoCurrencyPrice,
  shouldRoundCurrencyToWholeUnits,
} from './storefront-currency-price';
import {
  appendCountryContext,
  getCountryShoppingContext,
  getStorefrontLocale,
} from './storefront-localization';
import { getSeoProductName } from './storefront-product-slug-disambiguation';

export {
  getProductPriceRange,
  type ProductPriceRange,
  type ProductPriceSeoProduct,
} from './get-product-price-range';

interface BuildProductPriceSeoCopyInput {
  product: ProductPriceSeoProduct;
  merchantDisplayName: string;
  categoryName: string;
  currency: string;
  country?: string | null;
}

const _productPriceFormatterCache = new Map<string, Intl.NumberFormat>();
function getProductPriceFormatter(
  locale: string,
  currency: string,
  isInteger: boolean
): Intl.NumberFormat {
  const key = `${locale}:${currency}:${isInteger ? 'int' : 'frac'}`;
  let formatter = _productPriceFormatterCache.get(key);
  if (!formatter) {
    const options: Intl.NumberFormatOptions = {
      style: 'currency',
      currency,
    };

    if (isInteger) {
      options.maximumFractionDigits = 0;
      options.minimumFractionDigits = 0;
    }

    formatter = new Intl.NumberFormat(locale, options);
    _productPriceFormatterCache.set(key, formatter);
  }
  return formatter;
}

function formatProductPrice(
  price: number,
  currency: string,
  locale = getStorefrontLocale()
): string {
  const normalizedPrice = normalizeSeoCurrencyPrice(price, currency);
  const useWholeUnits =
    shouldRoundCurrencyToWholeUnits(currency) ||
    Number.isInteger(normalizedPrice);

  return getProductPriceFormatter(locale, currency, useWholeUnits).format(
    normalizedPrice
  );
}

export function formatProductPriceRange(
  range: ProductPriceRange | null,
  currency: string,
  locale = getStorefrontLocale()
): string | null {
  if (!range) {
    return null;
  }

  const min = formatProductPrice(range.min, currency, locale);

  if (!range.hasRange) {
    return min;
  }

  const max = formatProductPrice(range.max, currency, locale);
  return min === max ? min : `${min} - ${max}`;
}

export function buildProductPriceSeoCopy({
  product,
  merchantDisplayName,
  categoryName,
  currency,
  country,
}: BuildProductPriceSeoCopyInput) {
  const range = getProductPriceRange(product);
  const locale = getStorefrontLocale(country);
  const priceText = formatProductPriceRange(range, currency, locale);
  const productName = getSeoProductName(product);
  const category = categoryName.toLowerCase();
  const countryContext = getCountryShoppingContext(country);
  const title = appendCountryContext(`${productName} Price`, countryContext);
  const pricePhrase = appendCountryContext(
    `${productName} price`,
    countryContext
  );

  if (!range || !priceText) {
    return {
      title,
      description: `Check ${pricePhrase} on ${merchantDisplayName}. Review current ${category} availability, condition, delivery, warranty, and payment options before you buy.`,
      answer: `Check the current ${pricePhrase} on ${merchantDisplayName}, including availability, condition, delivery, warranty, and payment options before you buy.`,
      priceText: null,
      range,
    };
  }

  if (range.hasRange) {
    const minPrice = formatProductPrice(range.min, currency, locale);
    const maxPrice = formatProductPrice(range.max, currency, locale);

    if (minPrice !== maxPrice) {
      return {
        title,
        description: `${pricePhrase} starts from ${minPrice} on ${merchantDisplayName}. Compare variants, condition, warranty, delivery, and payment options before you buy.`,
        answer: `The ${pricePhrase} on ${merchantDisplayName} starts from ${minPrice} and goes up to ${maxPrice}, depending on storage, color, condition, and availability.`,
        priceText,
        range,
      };
    }
  }

  return {
    title,
    description: `${pricePhrase} is ${priceText} on ${merchantDisplayName}. Check specs, condition, warranty, delivery, and flexible payment options before you buy.`,
    answer: `The ${pricePhrase} on ${merchantDisplayName} is ${priceText}. Check specs, condition, warranty, delivery, and payment options before you buy.`,
    priceText,
    range,
  };
}
