import { readPackageDimensionsCm } from './package-dimensions';
import { productWeightToKg } from './product-weight-to-kg';
import type { ShipmentItem } from './types';

const FLOAT_MATCH_TOLERANCE = 0.001;

export interface CatalogProductRow {
  commodity_code: string | null;
  dimensions: unknown;
  id: string;
  name: string;
  weight_unit: string | null;
  weight_value: number | null;
}

interface PhysicalSignature {
  dimensions: ReturnType<typeof readPackageDimensionsCm>;
  hsCode: string;
  weight: number | null;
}

export function normalizeCatalogMatchText(
  value: string | null | undefined
): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function sameOptionalNumber(
  left: number | null | undefined,
  right: number | null | undefined
): boolean {
  if (left == null && right == null) return true;
  if (left == null || right == null) return false;
  return Math.abs(left - right) <= FLOAT_MATCH_TOLERANCE;
}

function extractPhysicalSignature(row: CatalogProductRow): PhysicalSignature {
  return {
    weight: productWeightToKg(row.weight_value, row.weight_unit),
    dimensions: readPackageDimensionsCm(row.dimensions),
    hsCode: (row.commodity_code ?? '').trim().toLowerCase(),
  };
}

function signaturesMatch(
  left: PhysicalSignature,
  right: PhysicalSignature
): boolean {
  if (!sameOptionalNumber(left.weight, right.weight)) {
    return false;
  }

  if (left.hsCode !== right.hsCode) {
    return false;
  }

  if (!left.dimensions && !right.dimensions) {
    return true;
  }

  if (!left.dimensions || !right.dimensions) {
    return false;
  }

  return (
    sameOptionalNumber(left.dimensions.length, right.dimensions.length) &&
    sameOptionalNumber(left.dimensions.width, right.dimensions.width) &&
    sameOptionalNumber(left.dimensions.height, right.dimensions.height)
  );
}

/**
 * Return the catalog row when all candidate rows share identical weight,
 * dimensions, and HS code; otherwise return `null` to signal ambiguity.
 */
export function resolveUnambiguousCatalogProduct(
  rows: CatalogProductRow[]
): CatalogProductRow | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0];

  const baseline = extractPhysicalSignature(rows[0]);
  for (let index = 1; index < rows.length; index++) {
    if (!signaturesMatch(baseline, extractPhysicalSignature(rows[index]))) {
      return null;
    }
  }
  return rows[0];
}

/**
 * Hydrate physical metadata from an authoritative catalog product row while
 * preserving checkout-specific values such as negotiated prices and vouchers.
 */
export function hydrateQuoteItemFromCatalog(
  item: ShipmentItem,
  product: CatalogProductRow
): ShipmentItem {
  const weightKg = productWeightToKg(product.weight_value, product.weight_unit);
  const dimensions = readPackageDimensionsCm(product.dimensions);
  const dbHsCode = product.commodity_code?.trim();
  const fallbackHsCode = item.hsCode?.trim();
  const hsCode = dbHsCode || fallbackHsCode || undefined;

  const {
    length: _clientLength,
    width: _clientWidth,
    height: _clientHeight,
    hsCode: _clientHsCode,
    ...preservedFields
  } = item;

  return {
    ...preservedFields,
    name: product.name.trim() || item.name,
    weight: weightKg ?? 1,
    ...(dimensions ?? {}),
    ...(hsCode ? { hsCode } : {}),
  };
}
