import type { SupabaseClient } from '@supabase/supabase-js';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import type { BrandAuthorityEntry } from './category-hub-types';
import type { BrandAuthorityEligibilityRow } from './projected-brand-authority-stock';

interface InventoryPage {
  merchantId: string;
  categorySlug: string;
  entry: BrandAuthorityEntry;
  from: number;
  size: number;
  select: string;
  projected: boolean;
  joinCategory: boolean;
}

interface CategoryInventory {
  id: string;
  name: string;
  is_active?: boolean | null;
  shop: { items: BrandAuthorityEligibilityRow[] } | null;
}

// A PDP has one brand and a short deadline. Start at its public category and
// follow the merchant FK, so an inactive/missing category has no inventory to
// read. Joining products directly to the category would lose junction and
// legacy matches and change which rows count towards the complete-pool cap.
export async function readBrandAuthorityPage(
  client: SupabaseClient,
  {
    merchantId,
    categorySlug,
    entry,
    from,
    size,
    select,
    projected,
    joinCategory,
  }: InventoryPage
): Promise<BrandAuthorityEligibilityRow[] | null> {
  const relation = joinCategory ? { referencedTable: 'shop.items' } : {};
  const prefix = joinCategory ? 'shop.items.' : '';
  const fields: string = joinCategory
    ? `id,name,is_active,shop:merchants!categories_merchant_id_fkey(items:products!products_merchant_id_fkey(${select}))`
    : select;
  const query = client
    .from(joinCategory ? 'categories' : 'products')
    .select(fields);
  if (joinCategory) {
    query
      .eq('merchant_id', merchantId)
      .eq('slug', categorySlug)
      .not('is_active', 'is', false);
  }
  query.eq(`${prefix}merchant_id`, merchantId).eq(`${prefix}status`, 'active');
  const brands = brandAuthorityTaxonomy.getBrandQueryValues(entry);
  const scope =
    brands.length === 1
      ? 'is_parent.eq.true,parent_product_id.is.null'
      : brands
          .flatMap((value) => [
            `and(is_parent.eq.true,brand.ilike.${value})`,
            `and(parent_product_id.is.null,brand.ilike.${value})`,
          ])
          .join(',');
  if (joinCategory) query.or(scope, relation);
  else query.or(scope);
  if (brands.length === 1) query.ilike(`${prefix}brand`, brands[0]);
  if (projected) {
    // Left embedding retains parents without an inventory anchor.
    query
      .eq(`${prefix}inventory_anchor.merchant_id`, merchantId)
      .eq(`${prefix}inventory_anchor.is_inventory_anchor`, true);
  }
  const page = query
    .order('updated_at', { ascending: false, ...relation })
    .order('id', { ascending: true, ...relation });
  if (!joinCategory) {
    const { data, error } = await page.range(from, from + size - 1);
    if (error) throw error;
    return (data ?? []) as unknown as BrandAuthorityEligibilityRow[];
  }
  const { data, error } = await page
    .range(from, from + size - 1, relation)
    .stripNulls()
    .maybeSingle<CategoryInventory>();
  if (error) throw error;
  if (!data || data.is_active === false) return null;
  if (
    typeof data.id !== 'string' ||
    typeof data.name !== 'string' ||
    !Array.isArray(data.shop?.items)
  ) {
    throw new Error('Invalid storefront category inventory');
  }
  return data.shop.items;
}
