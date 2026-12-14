import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { isExplicitlyTrackedVariantStock } from '@/lib/is-explicitly-tracked-variant-stock';
import { isPublicVariantPurchasable } from '@/lib/is-public-variant-purchasable';
import { getNormalizedVariantAttribute } from '@/lib/product-schema-attribute';
import { getEffectiveStock } from '@/lib/product-stock';
import type { Product } from '@/lib/products';
import { getSeoProductName } from '@/lib/storefront-product-slug-disambiguation';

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
  if (!condition) return '';
  return condition
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export function formatConditionLabel(
  condition?: string | null
): string | undefined {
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

export function formatWholeCurrency(price: number, currency: string): string {
  const normalizedCurrency = currency.trim().toUpperCase();
  const isNgn = normalizedCurrency === 'NGN';
  const amount = isNgn ? Math.round(price) : price;
  return formatDisplayCurrency(amount, normalizedCurrency, {
    ...(isNgn ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  });
}

function hasPurchasableChildStock(
  product: Product,
  stockQuantity: number | null | undefined
): boolean {
  if (product.manage_stock === false || stockQuantity === undefined) {
    return true;
  }
  if (stockQuantity === null) {
    const parentStock = product.stock_quantity ?? product.stock;
    return parentStock == null || getEffectiveStock(product) > 0;
  }
  return stockQuantity > 0;
}

export function isVariantRowPurchasable(
  product: Product,
  variant: NonNullable<Product['variants']>[number]
): boolean {
  if (isExplicitlyTrackedVariantStock(variant)) {
    return isPublicVariantPurchasable(product, variant);
  }
  return hasPurchasableChildStock(product, variant.stock_quantity);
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
}

function summarizePriceGroup(
  label: string,
  condition: string | undefined,
  candidates: readonly RawPriceCandidate[],
  currency: string
): { label: string; condition?: string; minPrice: number; priceText: string } {
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  const distinctTexts = new Set<string>();

  for (const item of candidates) {
    minPrice = Math.min(minPrice, item.price);
    maxPrice = Math.max(maxPrice, item.price);
    distinctTexts.add(item.priceText);
  }

  const minFormatted = formatWholeCurrency(minPrice, currency);
  const maxFormatted = formatWholeCurrency(maxPrice, currency);
  const priceText =
    distinctTexts.size <= 1 || minFormatted === maxFormatted
      ? minFormatted
      : `${minFormatted} – ${maxFormatted}`;

  return { label, condition, minPrice, priceText };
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
      !isVariantRowPurchasable(product, variant)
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
    });
  }

  for (const offer of product.offers ?? []) {
    const offerStatus =
      'status' in offer && typeof offer.status === 'string'
        ? offer.status
        : undefined;
    if (
      (offerStatus && offerStatus !== 'active') ||
      typeof offer.price !== 'number' ||
      !Number.isFinite(offer.price) ||
      offer.price <= 0
    ) {
      continue;
    }
    if (!hasPurchasableChildStock(product, offer.stock_quantity)) continue;

    const condition = formatConditionLabel(offer.condition);
    const conditionKey = normalizeConditionToken(offer.condition);
    candidates.push({
      baseLabel: condition || 'Standard Option',
      hasSpecParts: false,
      extraLabel: '',
      condition,
      conditionKey,
      price: offer.price,
      priceText: formatWholeCurrency(offer.price, currency),
    });
  }

  const baseGroups = new Map<string, RawPriceCandidate[]>();
  for (const candidate of candidates) {
    const key = `${candidate.baseLabel.toLowerCase()}::${candidate.conditionKey}`;
    const list = baseGroups.get(key) ?? [];
    list.push(candidate);
    baseGroups.set(key, list);
  }

  const resolvedRows: Array<{
    label: string;
    condition?: string;
    minPrice: number;
    priceText: string;
  }> = [];

  for (const group of baseGroups.values()) {
    const first = group[0];
    if (!first) continue;
    const hasUniformPrice = group.every(
      (item) => item.priceText === first.priceText
    );
    if (hasUniformPrice) {
      resolvedRows.push(
        summarizePriceGroup(first.baseLabel, first.condition, group, currency)
      );
      continue;
    }

    const subGroups = new Map<string, RawPriceCandidate[]>();
    for (const item of group) {
      const disambiguatedLabel = item.extraLabel
        ? item.hasSpecParts
          ? `${item.baseLabel} / ${item.extraLabel}`
          : item.extraLabel
        : item.baseLabel;
      const subKey = `${disambiguatedLabel.toLowerCase()}::${item.conditionKey}`;
      const subList = subGroups.get(subKey) ?? [];
      subList.push({ ...item, baseLabel: disambiguatedLabel });
      subGroups.set(subKey, subList);
    }

    for (const subGroup of subGroups.values()) {
      const head = subGroup[0];
      if (!head) continue;
      resolvedRows.push(
        summarizePriceGroup(head.baseLabel, head.condition, subGroup, currency)
      );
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
      inStock: true,
    }));
}
