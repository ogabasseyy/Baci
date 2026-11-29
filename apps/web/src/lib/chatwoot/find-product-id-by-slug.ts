import 'server-only';

import { createPublicClient } from '@/lib/supabase/public';

/**
 * The store's active product behind a slug today. A slug can be changed; the id
 * an offer recorded cannot.
 */
export async function findProductIdBySlug(input: {
  merchantId: string;
  slug: string;
}): Promise<string | null> {
  const supabase = createPublicClient({ clientInfo: 'baci-santa-chat-slug' });
  const { data, error } = await supabase
    .from('products')
    .select('id')
    .eq('merchant_id', input.merchantId)
    .eq('slug', input.slug)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw new Error('Product lookup failed');
  return data?.id ?? null;
}
