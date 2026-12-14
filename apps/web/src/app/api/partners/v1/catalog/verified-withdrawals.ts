import { createHash } from 'node:crypto';
import { createAnonClient } from '@/lib/supabase/anon';
import type { CrossRemListingBinding } from '@/schemas/crossrem-listing-binding';

// Match the database withdrawal trigger. Hashes avoid publishing the removed
// product and SKU identifiers through the public, read-only evidence table.
function fingerprints(merchantId: string, binding: CrossRemListingBinding) {
  const { productId, variantId, offerId, condition } = binding;
  const sources = [`product-v2:${productId}`];
  if (variantId) sources.push(`variant:${productId}:${variantId}:${condition}`);
  if (offerId) sources.push(`offer:${productId}:${offerId}:${condition}`);
  return sources.map((source) =>
    createHash('sha256').update(`${merchantId}:${source}`).digest('hex')
  );
}

export async function allWithdrawalsVerified(
  merchantId: string,
  missing: readonly CrossRemListingBinding[]
) {
  if (!missing.length) return false;
  const client = createAnonClient();
  // At most 80 SHA-256 values per PostgREST URL. Stop on the first gap.
  for (let i = 0; i < missing.length; i += 40) {
    const groups = missing
      .slice(i, i + 40)
      .map((binding) => fingerprints(merchantId, binding));
    const { data, error } = await client
      .from('crossrem_catalog_withdrawals')
      .select('fingerprint')
      .eq('merchant_id', merchantId)
      .in('fingerprint', [...new Set(groups.flat())]);
    if (error || !data)
      throw new Error('CrossRem withdrawal evidence unavailable');
    const confirmed = new Set(data.map((row) => row.fingerprint));
    if (!groups.every((keys) => keys.some((key) => confirmed.has(key))))
      return false;
  }
  return true;
}
