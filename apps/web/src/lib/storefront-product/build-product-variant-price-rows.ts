import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import { getNormalizedVariantAttribute } from '@/lib/product-schema-attribute';
import { productSchemaOfferShippingEligibility } from '@/lib/product-schema-offer-shipping-eligibility';
import type { Product } from '@/lib/products';
import { getSeoProductName } from '@/lib/storefront-product-slug-disambiguation';
import { formatWholeCurrency } from './format-whole-currency';

export interface ProductVariantPriceRow {
  label: string;
  condition?: string;
  priceText: string;
  inStock: boolean;
}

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

const NON_DISPLAY_ATTRIBUTE_KEYS = new Set([
  'ram',
  'storage',
  'sim_type',
  'sim type',
  'gtin',
  'mpn',
  'ean',
  'upc',
  'isbn',
  'barcode',
  'sku',
]);

function normalizeConditionToken(condition?: string | null): string {
  return condition
    ? condition
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
    : '';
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

function extractExtraAttributeLabel(
  attributes: Record<string, string> | null | undefined
): string {
  if (!attributes) return '';
  return Object.entries(attributes)
    .filter(([key, value]) => {
      const normalizedKey = key.trim().toLowerCase();
      return (
        !NON_DISPLAY_ATTRIBUTE_KEYS.has(normalizedKey) &&
        typeof value === 'string' &&
        value.trim().length > 0
      );
    })
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, value]) => value.trim())
    .join(' / ');
}

interface RawPriceCandidate {
  baseLabel: string;
  hasSpecParts: boolean;
  extraLabel: string;
  condition?: string;
  conditionKey: string;
  price: number;
  priceText: string;
  inStock: boolean;
}

function summarizePriceGroup(
  label: string,
  condition: string | undefined,
  candidates: readonly RawPriceCandidate[],
  currency: string
): {
  label: string;
  condition?: string;
  minPrice: number;
  priceText: string;
  inStock: boolean;
} {
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let inStock = false;
  const distinctTexts = new Set<string>();

  for (const item of candidates) {
    minPrice = Math.min(minPrice, item.price);
    maxPrice = Math.max(maxPrice, item.price);
    inStock ||= item.inStock;
    distinctTexts.add(item.priceText);
  }

  const minFormatted = formatWholeCurrency(minPrice, currency);
  const maxFormatted = formatWholeCurrency(maxPrice, currency);
  const priceText =
    distinctTexts.size <= 1 || minFormatted === maxFormatted
      ? minFormatted
      : `${minFormatted} – ${maxFormatted}`;

  return { label, condition, minPrice, priceText, inStock };
}

export function buildProductVariantPriceRows(
  product: Product,
  currency: string
): ProductVariantPriceRow[] {
  const candidates: RawPriceCandidate[] = [];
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
      !productSchemaOfferShippingEligibility.isVariantOfferEligible(
        product,
        variant
      )
    ) {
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
    const baseLabel =
      specParts.length > 0
        ? specParts.join(' / ')
        : condition || getSeoProductName(product);

    candidates.push({
      baseLabel,
      hasSpecParts: specParts.length > 0,
      extraLabel: extractExtraAttributeLabel(variant.attributes),
      condition,
      conditionKey,
      price: rawPrice,
      priceText: formatWholeCurrency(rawPrice, currency),
      inStock: productSchemaOfferShippingEligibility.isVariantVerifiedInStock(
        product,
        variant
      ),
    });
  }

  const variantConditionPriceKeys = new Set(
    candidates.map((item) => `${item.conditionKey}::${item.priceText}`)
  );

  for (const offer of product.offers ?? []) {
    if (
      typeof offer.price !== 'number' ||
      !Number.isFinite(offer.price) ||
      offer.price <= 0 ||
      !productSchemaOfferShippingEligibility.isConditionOfferEligible(
        product,
        offer
      )
    ) {
      continue;
    }

    const condition = formatConditionLabel(offer.condition);
    const conditionKey = normalizeConditionToken(offer.condition);
    const priceText = formatWholeCurrency(offer.price, currency);
    if (variantConditionPriceKeys.has(`${conditionKey}::${priceText}`)) {
      continue;
    }
    candidates.push({
      baseLabel: condition || 'Standard Option',
      hasSpecParts: false,
      extraLabel: '',
      condition,
      conditionKey,
      price: offer.price,
      priceText,
      inStock:
        productSchemaOfferShippingEligibility.isConditionOfferVerifiedInStock(
          product,
          offer
        ),
    });
  }

  const baseGroups = new Map<string, RawPriceCandidate[]>();
  for (const candidate of candidates) {
    const key = `${candidate.baseLabel.toLowerCase()}::${candidate.conditionKey}`;
    const list = baseGroups.get(key) ?? [];
    list.push(candidate);
    baseGroups.set(key, list);
  }

  const resolvedRows: {
    label: string;
    condition?: string;
    minPrice: number;
    priceText: string;
    inStock: boolean;
  }[] = [];

  for (const group of baseGroups.values()) {
    const first = group[0];
    if (!first) continue;
    if (group.every((item) => item.priceText === first.priceText)) {
      resolvedRows.push(
        summarizePriceGroup(first.baseLabel, first.condition, group, currency)
      );
      continue;
    }

    const subGroups = new Map<string, RawPriceCandidate[]>();
    for (const item of group) {
      const label = item.extraLabel
        ? item.hasSpecParts
          ? `${item.baseLabel} / ${item.extraLabel}`
          : item.extraLabel
        : item.baseLabel;
      const subKey = `${label.toLowerCase()}::${item.conditionKey}`;
      subGroups.set(subKey, [
        ...(subGroups.get(subKey) ?? []),
        { ...item, baseLabel: label },
      ]);
    }
    for (const subGroup of subGroups.values()) {
      if (subGroup[0]) {
        resolvedRows.push(
          summarizePriceGroup(
            subGroup[0].baseLabel,
            subGroup[0].condition,
            subGroup,
            currency
          )
        );
      }
    }
  }

  const seenRowKeys = new Set<string>();
  return resolvedRows
    .sort((a, b) => a.minPrice - b.minPrice)
    .filter((row) => {
      const key = `${row.label.toLowerCase()}::${(row.condition ?? '').toLowerCase()}::${row.priceText}`;
      if (seenRowKeys.has(key)) return false;
      seenRowKeys.add(key);
      return true;
    })
    .map((row) => ({
      label: row.label,
      ...(row.condition ? { condition: row.condition } : {}),
      priceText: row.priceText,
      inStock: row.inStock,
    }));
}
