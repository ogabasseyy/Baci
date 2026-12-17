import type { NormalizedProduct } from '@/lib/normalize-product';
export type Listing = Pick<
  NormalizedProduct,
  | 'id'
  | 'slug'
  | 'name'
  | 'price'
  | 'availability'
  | 'category_slug'
  | 'condition'
  | 'product_key_specs'
  | 'canonical_url'
  | 'has_condition_offers'
  | 'has_variants'
>;
export interface PriceGuideProps {
  label: string;
  prefix: string;
  products: Listing[];
  redmi?: boolean;
}

export function priceGuideRows(products: Listing[]) {
  const seen = new Set<string>();
  const rows = products
    .filter((p) => {
      if (
        !p.slug ||
        !p.name?.trim() ||
        p.availability !== 'InStock' ||
        !Number.isFinite(p.price) ||
        p.price <= 0 ||
        seen.has(p.id)
      )
        return false;
      seen.add(p.id);
      return true;
    })
    .sort((a, b) => a.price - b.price);
  return rows;
}
