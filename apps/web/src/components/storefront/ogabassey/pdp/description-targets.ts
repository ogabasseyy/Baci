import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getProductUrl } from '@/lib/product-url';
import { createPublicClient } from '@/lib/supabase/public';
import type { DescriptionTarget } from './description-links';

interface ProductRow {
  id: string;
  name: string;
  slug: string | null;
  category: string | null;
  categories: { slug: string } | null;
  canonical_url: string | null;
}

// One shared name/path projection across PDPs. Never load images, variants or prices.
export async function getDescriptionTargets(): Promise<DescriptionTarget[]> {
  'use cache';
  cacheLife('products');
  cacheTag('products', `products-${OGABASSEY_MERCHANT_ID}`);
  const db = createPublicClient({
    clientInfo: 'baci-ogabassey-description-links',
    signal: AbortSignal.timeout(3000),
  });
  const targets: DescriptionTarget[] = [];
  const size = 1000;
  for (let offset = 0; offset < 10000; offset += size) {
    const { data, error } = await db
      .from('products')
      .select(
        'id,name,slug,category,canonical_url,categories:category_id(slug)'
      )
      .eq('merchant_id', OGABASSEY_MERCHANT_ID)
      .eq('status', 'active')
      .or('is_parent.eq.true,parent_product_id.is.null')
      .order('id')
      .range(offset, offset + size - 1)
      .overrideTypes<ProductRow[], { merge: false }>();
    if (error) throw error;
    for (const row of data) {
      if (!row.slug || !row.name?.trim()) continue;
      targets.push({
        id: row.id,
        name: row.name,
        slug: row.slug,
        href: getProductUrl({ ...row, slug: row.slug }),
      });
    }
    if (data.length < size) return targets;
  }
  // Don't resolve ambiguous names against an incomplete catalogue.
  return [];
}
