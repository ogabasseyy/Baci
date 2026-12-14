import 'server-only';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createAnonClient } from '@/lib/supabase/anon';
import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';

type Reference = {
  id: string;
  slug: string;
  variantId: string | null;
  price: number | null;
};

// The remote assistant may nominate a SKU. Only Baci supplies the public card.
export async function ogabasseyVpsCard(
  merchantId: string,
  ref: Reference,
  prices?: Set<number>
): Promise<StorefrontAgentUiProduct | null> {
  const result = await readStorefrontPdpCoreSnapshot(createAnonClient(), {
    merchantId,
    productSlug: ref.slug,
  });
  if (result.status !== 'found' || result.value.kind !== 'product') return null;
  const row = result.value.product;
  if (
    row.id !== ref.id ||
    row.variant_model !== 'sku_matrix' ||
    Number(row.minimum_order_quantity ?? 1) !== 1
  )
    return null;
  const parsed = projectChatwootProductCard({
    merchantId,
    product: row,
    currency: 'NGN',
    requestedSlug: ref.slug,
  });
  if (!parsed.ok) return null;
  const p = parsed.product;
  const selected = ref.variantId
    ? p.variants.find((v) => v.id === ref.variantId)
    : undefined;
  if (
    ref.variantId &&
    (!selected ||
      selected.price !== ref.price ||
      selected.availability !== 'in_stock')
  )
    return null;
  if (!ref.variantId && ref.price !== null) return null;
  if (selected) prices?.add(selected.price);
  else
    for (const v of p.variants)
      if (v.availability === 'in_stock') prices?.add(v.price);
  return {
    id: ref.id,
    slug: p.slug,
    name: p.name,
    brand: null,
    category: null,
    description: null,
    variantModel: 'sku_matrix',
    hasVariants: true,
    hasConditionOffers: false,
    minimumOrderQuantity: 1,
    stock: null,
    manageStock: row.manage_stock !== false,
    price: selected?.price ?? p.price,
    imageUrl: selected ? (selected.image ?? null) : (p.image ?? null),
    ...(selected ? { selection: { variant_id: selected.id } } : {}),
  };
}
