import { getPrimaryProductImage } from '@/lib/product-image';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';

export const PUBLIC_MCP_PRODUCT_SELECT =
  'id, name, slug, description, brand, category, price, compare_at_price, condition, stock, stock_quantity, manage_stock, low_stock_threshold, images, canonical_url, has_variants, available_conditions, created_at, categories:category_id(id, name, slug), product_categories:product_categories(category_id, categories(id, name, slug))';

export const PUBLIC_MCP_PRODUCT_SELECT_INNER_CATEGORY =
  'id, name, slug, description, brand, category, price, compare_at_price, condition, stock, stock_quantity, manage_stock, low_stock_threshold, images, canonical_url, has_variants, available_conditions, created_at, categories:category_id(id, name, slug), product_categories:product_categories!inner(category_id, categories(id, name, slug))';

interface CategoryRef {
  id?: string | null;
  name?: string | null;
  slug?: string | null;
}

export interface PublicMcpProductRow {
  id: string;
  name: string;
  slug: string | null;
  description?: string | null;
  brand?: string | null;
  category?: string | null;
  price: number;
  compare_at_price?: number | null;
  condition?: string | null;
  stock?: number | null;
  stock_quantity?: number | null;
  manage_stock?: boolean | null;
  low_stock_threshold?: number | null;
  images?: Array<string | { url?: string | null }> | null;
  canonical_url?: string | null;
  has_variants?: boolean | null;
  available_conditions?: string[] | null;
  created_at?: string | null;
  categories?: CategoryRef | CategoryRef[] | null;
  product_categories?: Array<{
    category_id?: string | null;
    categories?: CategoryRef | CategoryRef[] | null;
  }> | null;
}

function getPrimaryCategory(
  categories: PublicMcpProductRow['categories']
): CategoryRef | null {
  if (!categories) return null;
  return Array.isArray(categories) ? (categories[0] ?? null) : categories;
}

function collectRowCategoryCandidates(row: PublicMcpProductRow): string[] {
  const values: string[] = [];
  if (row.category) values.push(row.category);

  const primary = getPrimaryCategory(row.categories);
  if (primary?.name) values.push(primary.name);
  if (primary?.slug) values.push(primary.slug);

  for (const link of row.product_categories ?? []) {
    const linked = Array.isArray(link.categories)
      ? link.categories
      : link.categories
        ? [link.categories]
        : [];
    for (const cat of linked) {
      if (cat?.name) values.push(cat.name);
      if (cat?.slug) values.push(cat.slug);
    }
  }
  return values;
}

export function escapePublicMcpIlike(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
}

export function sortPublicMcpBrowseRows(
  rows: PublicMcpProductRow[],
  sort: 'relevance' | 'price_asc' | 'price_desc' | 'newest'
): PublicMcpProductRow[] {
  if (sort === 'price_asc') return [...rows].sort((a, b) => a.price - b.price);
  if (sort === 'price_desc') return [...rows].sort((a, b) => b.price - a.price);
  return [...rows].sort((a, b) =>
    (b.created_at ?? '').localeCompare(a.created_at ?? '')
  );
}

export function matchesPublicMcpCategoryFilter(
  row: PublicMcpProductRow,
  categoryFilter: string
): boolean {
  const needle = categoryFilter.trim().toLowerCase();
  if (!needle) return true;
  return collectRowCategoryCandidates(row).some((candidate) =>
    candidate.toLowerCase().includes(needle)
  );
}

export function projectPublicMcpProduct(
  row: PublicMcpProductRow,
  baseUrl: string,
  currency: string,
  includeDescription: boolean
) {
  const primaryCategory = getPrimaryCategory(row.categories);
  const availability = getStorefrontAgentAvailability({
    manage_stock: coerceStorefrontManageStock(row.manage_stock),
    stock: row.stock,
    stock_quantity: row.stock_quantity,
    low_stock_threshold: row.low_stock_threshold,
  });

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    brand: row.brand ?? null,
    category: primaryCategory?.name ?? row.category ?? null,
    price: row.price,
    compare_at_price: row.compare_at_price ?? null,
    currency,
    condition: row.condition ?? 'new',
    availability,
    has_variants: Boolean(row.has_variants),
    available_conditions: row.available_conditions ?? [],
    image: getPrimaryProductImage(row.images),
    url: buildAgentProductUrl({
      baseUrl,
      product: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        category: row.category,
        canonical_url: row.canonical_url,
        categories: primaryCategory,
      },
    }),
    ...(includeDescription ? { description: row.description ?? null } : {}),
  };
}
