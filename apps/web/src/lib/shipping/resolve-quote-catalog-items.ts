import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeLikePattern } from '@/lib/sanitize-core';
import {
  type CatalogProductRow,
  hydrateQuoteItemFromCatalog,
  normalizeCatalogMatchText,
  resolveUnambiguousCatalogProduct,
} from './hydrate-quote-catalog-item';
import type { ShipmentItem } from './types';

const CATALOG_PRODUCT_COLUMNS =
  'id, name, weight_value, weight_unit, dimensions, commodity_code';
const MAX_LEGACY_NAME_FALLBACK_QUERIES = 20;
const ILIKE_PAGE_SIZE = 100;
const MAX_ILIKE_PAGES = 20;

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
    const normalizedId = row.id?.trim().toLowerCase();
    if (normalizedId) {
      byId.set(normalizedId, row);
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
    const key = normalizeCatalogMatchText(row.name);
    if (!key) continue;
    if (filterNormalizedName && key !== filterNormalizedName) continue;
    const existing = rowsByName.get(key) ?? [];
    if (!existing.some((candidate) => candidate.id === row.id)) {
      existing.push(row);
      rowsByName.set(key, existing);
    }
  }
}

async function collectIlikeCandidatesForName(
  supabase: SupabaseClient,
  merchantId: string,
  normalized: string,
  rawName: string,
  rowsByName: Map<string, CatalogProductRow[]>
): Promise<void> {
  const existing = rowsByName.get(normalized) ?? [];
  if (
    existing.length > 1 &&
    resolveUnambiguousCatalogProduct(existing) === null
  ) {
    return;
  }

  const words = rawName.split(/\s+/).filter(Boolean);
  if (words.length === 0) return;
  const pattern = `%${words.map(sanitizeLikePattern).join('%')}%`;

  for (let page = 0; page < MAX_ILIKE_PAGES; page++) {
    const from = page * ILIKE_PAGE_SIZE;
    const to = from + ILIKE_PAGE_SIZE - 1;
    const baseQuery = supabase
      .from('products')
      .select(CATALOG_PRODUCT_COLUMNS)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .ilike('name', pattern);
    const orderedQuery =
      typeof (baseQuery as { order?: unknown }).order === 'function'
        ? baseQuery.order('id', { ascending: true })
        : baseQuery;
    const canPaginate =
      typeof (orderedQuery as { range?: unknown }).range === 'function';
    const { data: ilikeRows, error: ilikeError } = canPaginate
      ? await orderedQuery.range(from, to)
      : await orderedQuery.limit(ILIKE_PAGE_SIZE);

    if (ilikeError) {
      console.warn('Quote catalog ilike lookup failed:', ilikeError.message);
      return;
    }

    const pageRows = (ilikeRows ?? []) as CatalogProductRow[];
    addRowsByNormalizedName(rowsByName, pageRows, normalized);

    const updated = rowsByName.get(normalized) ?? [];
    if (
      updated.length > 1 &&
      resolveUnambiguousCatalogProduct(updated) === null
    ) {
      return;
    }
    if (!canPaginate || pageRows.length < ILIKE_PAGE_SIZE) {
      return;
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
    const normalized = normalizeCatalogMatchText(item.name);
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

  // Run normalized ilike lookup even when exact matching found a row so
  // whitespace/case variants with conflicting weights/dimensions still resolve
  // as ambiguous instead of picking one spelling.
  const fallbackEntries = Array.from(rawNameByNormalized.entries()).slice(
    0,
    MAX_LEGACY_NAME_FALLBACK_QUERIES
  );

  await Promise.all(
    fallbackEntries.map(([normalized, rawName]) =>
      collectIlikeCandidatesForName(
        supabase,
        merchantId,
        normalized,
        rawName,
        rowsByName
      )
    )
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
        .map((item) => item.product_id?.trim().toLowerCase())
        .filter((id): id is string => Boolean(id))
    )
  );
  const legacyItemsWithoutId = items.filter((item) => !item.product_id?.trim());

  const [byId, rowsByNormalizedName] = await Promise.all([
    fetchProductsByIds(supabase, merchantId, productIds),
    fetchProductsByLegacyNames(supabase, merchantId, legacyItemsWithoutId),
  ]);

  return items.map((item) => {
    const productId = item.product_id?.trim().toLowerCase();
    if (productId) {
      const product = byId.get(productId);
      return product ? hydrateQuoteItemFromCatalog(item, product) : item;
    }

    const normalizedName = normalizeCatalogMatchText(item.name);
    const candidates = normalizedName
      ? (rowsByNormalizedName.get(normalizedName) ?? [])
      : [];
    const unambiguousProduct = resolveUnambiguousCatalogProduct(candidates);
    return unambiguousProduct
      ? hydrateQuoteItemFromCatalog(item, unambiguousProduct)
      : item;
  });
}
