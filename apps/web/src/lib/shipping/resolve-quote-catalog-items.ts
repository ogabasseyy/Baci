import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeLikePattern } from '@/lib/sanitize-core';
import { readPackageDimensionsCm } from './package-dimensions';
import { productWeightToKg } from './product-weight-to-kg';
import type { ShipmentItem } from './types';

const CATALOG_PRODUCT_COLUMNS =
  'id, name, weight_value, weight_unit, dimensions, commodity_code';
const MAX_LEGACY_NAME_FALLBACK_QUERIES = 20;
const FLOAT_MATCH_TOLERANCE = 0.001;

interface CatalogProductRow {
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

function normalizeText(value: string | null | undefined): string {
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

function resolveUnambiguousProduct(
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

function hydrateItemFromCatalog(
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

async function fetchProductsByIds(
  supabase: SupabaseClient,
  merchantId: string,
  productIds: string[]
): Promise<Map<string, CatalogProductRow>> {
  const byId = new Map<string, CatalogProductRow>();
  if (productIds.length === 0) return byId;

  const { data, error } = await supabase
    .from('products')
    .select(CATALOG_PRODUCT_COLUMNS)
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .in('id', productIds)
    .limit(productIds.length);

  if (error) {
    console.warn('Quote catalog lookup by product_id failed:', error.message);
    return byId;
  }

  for (const row of (data ?? []) as CatalogProductRow[]) {
    if (row.id) {
      byId.set(row.id, row);
    }
  }
  return byId;
}

function addRowsByNormalizedName(
  rowsByName: Map<string, CatalogProductRow[]>,
  rows: CatalogProductRow[],
  filterNormalizedName?: string
) {
  for (const row of rows) {
    const key = normalizeText(row.name);
    if (!key) continue;
    if (filterNormalizedName && key !== filterNormalizedName) continue;
    const existing = rowsByName.get(key) ?? [];
    if (!existing.some((candidate) => candidate.id === row.id)) {
      existing.push(row);
      rowsByName.set(key, existing);
    }
  }
}

async function fetchProductsByLegacyNames(
  supabase: SupabaseClient,
  merchantId: string,
  legacyItems: ShipmentItem[]
): Promise<Map<string, CatalogProductRow[]>> {
  const rowsByName = new Map<string, CatalogProductRow[]>();
  const rawNameByNormalized = new Map<string, string>();

  for (const item of legacyItems) {
    const normalized = normalizeText(item.name);
    if (!normalized || rawNameByNormalized.has(normalized)) continue;
    rawNameByNormalized.set(normalized, item.name.trim());
  }

  if (rawNameByNormalized.size === 0) return rowsByName;

  const exactCandidates = Array.from(rawNameByNormalized.values());
  const { data, error } = await supabase
    .from('products')
    .select(CATALOG_PRODUCT_COLUMNS)
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .in('name', exactCandidates)
    .limit(Math.max(exactCandidates.length * 10, 50));

  if (error) {
    console.warn('Quote catalog lookup by name failed:', error.message);
    return rowsByName;
  }

  addRowsByNormalizedName(rowsByName, (data ?? []) as CatalogProductRow[]);

  const unmatchedEntries = Array.from(rawNameByNormalized.entries())
    .filter(([normalized]) => !rowsByName.has(normalized))
    .slice(0, MAX_LEGACY_NAME_FALLBACK_QUERIES);

  await Promise.all(
    unmatchedEntries.map(async ([normalized, rawName]) => {
      const words = rawName.split(/\s+/).filter(Boolean);
      if (words.length === 0) return;

      const pattern = `%${words.map(sanitizeLikePattern).join('%')}%`;
      const { data: ilikeRows, error: ilikeError } = await supabase
        .from('products')
        .select(CATALOG_PRODUCT_COLUMNS)
        .eq('merchant_id', merchantId)
        .eq('status', 'active')
        .ilike('name', pattern)
        .limit(10);

      if (ilikeError) {
        console.warn('Quote catalog ilike lookup failed:', ilikeError.message);
        return;
      }

      addRowsByNormalizedName(
        rowsByName,
        (ilikeRows ?? []) as CatalogProductRow[],
        normalized
      );
    })
  );

  return rowsByName;
}

/**
 * Hydrate client quote items with authoritative catalog physical metadata
 * (`name`, `weight`, `dimensions`, `commodity_code`) while preserving client
 * checkout item values (e.g., negotiated prices and zero-valued vouchers).
 */
export async function resolveQuoteCatalogItems(
  supabase: SupabaseClient,
  merchantId: string,
  items: ShipmentItem[]
): Promise<ShipmentItem[]> {
  if (
    !merchantId ||
    items.length === 0 ||
    typeof supabase?.from !== 'function'
  ) {
    return items;
  }

  const productIds = Array.from(
    new Set(
      items
        .map((item) => item.product_id?.trim())
        .filter((id): id is string => Boolean(id))
    )
  );
  const legacyItemsWithoutId = items.filter((item) => !item.product_id?.trim());

  const [byId, rowsByNormalizedName] = await Promise.all([
    fetchProductsByIds(supabase, merchantId, productIds),
    fetchProductsByLegacyNames(supabase, merchantId, legacyItemsWithoutId),
  ]);

  return items.map((item) => {
    const productId = item.product_id?.trim();
    if (productId) {
      const product = byId.get(productId);
      return product ? hydrateItemFromCatalog(item, product) : item;
    }

    const normalizedName = normalizeText(item.name);
    const candidates = normalizedName
      ? (rowsByNormalizedName.get(normalizedName) ?? [])
      : [];
    const unambiguousProduct = resolveUnambiguousProduct(candidates);
    return unambiguousProduct
      ? hydrateItemFromCatalog(item, unambiguousProduct)
      : item;
  });
}
