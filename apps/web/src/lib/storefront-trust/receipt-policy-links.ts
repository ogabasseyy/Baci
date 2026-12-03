import type { MerchantTrustProfileDraft } from '@baci/shared';
import type { ReceiptPolicyLinks } from '@baci/shared/receipt';
import { resolveInvoiceStoreUrl } from '@/lib/invoice-store-url';
import { getEnabledReceiptPolicyLinks } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { createPublicClient } from '@/lib/supabase/public';

export async function resolveReceiptPolicyLinks(
  slug: string,
  trustProfile: MerchantTrustProfileDraft | null | undefined
): Promise<ReceiptPolicyLinks | undefined> {
  const links = getEnabledReceiptPolicyLinks({
    slug,
    trust_profile: trustProfile,
  });
  if (!links) return undefined;
  const { warranty, returns } = links;

  const baseUrl = (await resolveInvoiceStoreUrl(slug)).replace(/\/+$/, '');
  return {
    ...(warranty ? { warranty: `${baseUrl}${warranty}` } : {}),
    ...(returns ? { returns: `${baseUrl}${returns}` } : {}),
  };
}

export async function loadPublicReceiptPolicyLinks(
  slug: string,
  timeoutMs = 1500
): Promise<ReceiptPolicyLinks | undefined> {
  if (timeoutMs <= 0) return undefined;

  const supabase = createPublicClient({
    clientInfo: 'baci-receipt-policy-links',
    timeoutMs,
  });
  const { data, error } = await supabase
    .from('merchants')
    .select('slug, trust_profile')
    .eq('slug', slug)
    .eq('is_published', true)
    .maybeSingle();

  if (error) throw error;
  return data
    ? resolveReceiptPolicyLinks(data.slug, data.trust_profile)
    : undefined;
}
