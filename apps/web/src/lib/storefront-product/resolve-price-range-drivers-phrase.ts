import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import type { Product } from '@/lib/products';
import type { ProductVariantPriceRow } from './build-product-variant-price-rows';
import { formatWholeCurrency } from './format-whole-currency';
import { isVariantRowPurchasable } from './is-variant-row-purchasable';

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
const CORE_SPEC_AXES = new Set(PRIORITY_DRIVER_ORDER);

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
  if (drivers.length === 0) return 'the selected configuration';
  if (drivers.length === 1) return drivers[0] ?? 'the selected configuration';
  if (drivers.length === 2) return `${drivers[0]} and ${drivers[1]}`;
  return `${drivers.slice(0, -1).join(', ')}, and ${drivers.at(-1)}`;
}

interface VariantPricePoint {
  axes: Map<string, string>;
  conditionKey: string;
  priceKey: string;
}

function hasControlledAxisPriceSpread(
  axis: string,
  points: readonly VariantPricePoint[],
  allAxes: readonly string[]
): boolean {
  const pricesByControlBucket = new Map<string, Map<string, Set<string>>>();
  for (const point of points) {
    const axisValue = point.axes.get(axis);
    if (!axisValue) continue;
    const controlKey = [
      `c:${point.conditionKey}`,
      ...allAxes
        .filter((other) => other !== axis)
        .map((other) => `${other}:${point.axes.get(other) ?? ''}`),
    ].join('||');
    const byValue =
      pricesByControlBucket.get(controlKey) ?? new Map<string, Set<string>>();
    const prices = byValue.get(axisValue) ?? new Set<string>();
    prices.add(point.priceKey);
    byValue.set(axisValue, prices);
    pricesByControlBucket.set(controlKey, byValue);
  }
  for (const byValue of pricesByControlBucket.values()) {
    if (byValue.size < 2) continue;
    const signatures = new Set(
      [...byValue.values()].map((prices) => [...prices].sort().join('|'))
    );
    if (signatures.size >= 2) return true;
  }
  return false;
}

/**
 * Derives factual price-driving configuration axes from purchasable variants
 * without misattributing confounded secondary axes (such as a colour offered in
 * only one storage tier when storage + condition already determine every price).
 */
export function resolvePriceRangeDriversPhrase(
  product: Product,
  priceRows: readonly ProductVariantPriceRow[],
  currency: string
): string {
  const points: VariantPricePoint[] = [];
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
    const conditionKey = (variant.condition ?? product.condition ?? '')
      .trim()
      .toLowerCase();
    const axes = new Map<string, string>();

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
      const valueKey = rawValue.trim().toLowerCase();
      axes.set(axisLabel, valueKey);
      const axisValues =
        pricesByAxisValue.get(axisLabel) ?? new Map<string, Set<string>>();
      const valuePrices = axisValues.get(valueKey) ?? new Set<string>();
      valuePrices.add(priceKey);
      axisValues.set(valueKey, valuePrices);
      pricesByAxisValue.set(axisLabel, axisValues);
    }
    points.push({ axes, conditionKey, priceKey });
  }

  const allAxes = [...pricesByAxisValue.keys()].sort();
  const coreSpecGroups = new Map<string, Set<string>>();
  for (const point of points) {
    const coreKey = [
      point.conditionKey,
      ...[...CORE_SPEC_AXES].map((axis) => point.axes.get(axis) ?? ''),
    ].join('||');
    const prices = coreSpecGroups.get(coreKey) ?? new Set<string>();
    prices.add(point.priceKey);
    coreSpecGroups.set(coreKey, prices);
  }
  const coreSpecsFullyExplainPrices = [...coreSpecGroups.values()].every(
    (prices) => prices.size <= 1
  );

  const attributeDrivers = [...pricesByAxisValue.entries()]
    .filter(([axis, axisValues]) => {
      if (axisValues.size < 2) return false;
      if (hasControlledAxisPriceSpread(axis, points, allAxes)) {
        return true;
      }
      if (!CORE_SPEC_AXES.has(axis) && coreSpecsFullyExplainPrices) {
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
