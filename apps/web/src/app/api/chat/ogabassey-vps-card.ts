import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import 'server-only';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createAnonClient } from '@/lib/supabase/anon';
import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';

import { formatPhoneStorage } from './format-phone-storage';

type Reference = {
  id: string;
  slug: string | null;
  variantId: string | null;
  price: number | null;
};

// The remote assistant may nominate a SKU. Only Baci supplies the public card.
export async function ogabasseyVpsCard(
  merchantId: string,
  ref: Reference,
  mode: 'history' | 'reply' = 'reply',
  signal?: AbortSignal
): Promise<
  | (StorefrontAgentUiProduct & {
      verifiedOffer?: string;
      option?: {
        attributes: Record<string, string>;
        condition?: string | null;
      };
    })
  | null
> {
  if (signal?.aborted) return null;
  const client = createAnonClient();
  let slug = ref.slug;
  // Older Baci cards may carry just the ID. Resolve it within this storefront,
  // then run exactly the same PDP and variant checks as a fully linked card.
  if (!slug && mode === 'history') {
    const lookup = client
      .from('products')
      .select('slug')
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .eq('id', ref.id);
    const { data, error } = await (signal
      ? lookup.abortSignal(signal)
      : lookup
    ).maybeSingle();
    if (error || !data?.slug) return null;
    slug = data.slug;
  }
  if (!slug || signal?.aborted) return null;
  const result = await readStorefrontPdpCoreSnapshot(client, {
    merchantId,
    productSlug: slug,
    ...(signal ? { signal } : {}),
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
    requestedSlug: slug,
  });
  if (!parsed.ok) return null;
  const p = parsed.product;
  if (!p.variants.some((v) => v.availability === 'in_stock')) return null;
  const selected = ref.variantId
    ? p.variants.find((v) => v.id === ref.variantId)
    : undefined;
  if (
    ref.variantId &&
    (!selected ||
      (mode === 'reply' && selected.price !== ref.price) ||
      selected.availability !== 'in_stock')
  )
    return null;
  if (!ref.variantId && ref.price !== null) return null;
  const price = selected?.price ?? p.price;
  const format = (value: number) =>
    value.toLocaleString('en-NG', {
      maximumFractionDigits: 2,
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    });
  const amount = format(price);
  // A comparison can identify a model without identifying a single SKU.
  // Show capacity prices without implying the lowest price buys every size.
  const capacities = new Map<string, number>();
  if (!selected && mode === 'reply') {
    for (const variant of p.variants) {
      if (variant.availability !== 'in_stock') continue;
      const storage = variant.attributes.storage ?? variant.attributes.capacity;
      const size = storage?.trim().match(/^([1-9]\d{0,3})\s*(gb|tb)$/iu);
      if (!size) continue;
      const gigabytes =
        Number(size[1]) * (size[2].toLowerCase() === 'tb' ? 1024 : 1);
      const label = formatPhoneStorage(gigabytes).replace(' ', '');
      capacities.set(
        label,
        Math.min(
          variant.price,
          capacities.get(label) ?? Number.POSITIVE_INFINITY
        )
      );
    }
  }
  const rates =
    capacities.size > 1
      ? [...capacities]
          .sort((a, b) => a[1] - b[1])
          .slice(0, 6)
          .map(([size, from]) => `${size} from ₦${format(from)}`)
          .join(', ')
      : '';
  let verifiedOffer = `The ${p.name} starts at ₦${amount}. ${rates ? `${rates}. ` : ''}Choose Options to see all colours and storage sizes.`;
  if (selected) {
    const condition = (selected.condition ?? p.condition)?.replaceAll('_', ' ');
    const attributes = Object.entries(selected.attributes)
      .filter(([key]) => !/hex/i.test(key))
      .map(([, value]) => value)
      .join(', ');
    const subject = [condition, p.name].filter(Boolean).join(' ');
    verifiedOffer = `The ${subject}${attributes ? ` in ${attributes}` : ''} is available to order online for ₦${amount}.`;
  }
  return {
    verifiedOffer,
    ...(selected
      ? {
          option: {
            attributes: selected.attributes,
            condition: selected.condition ?? p.condition,
          },
        }
      : {}),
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
    manageStock: isProductStockManaged(row),
    price,
    imageUrl: selected ? (selected.image ?? null) : (p.image ?? null),
    ...(selected ? { selection: { variant_id: selected.id } } : {}),
  };
}
