import type { MerchantTrustProfileDraft } from '@baci/shared';
import type {
  ProformaPolicyLinks,
  ReceiptPolicyLinks,
} from '@baci/shared/receipt';
import { resolveInvoiceStoreUrl } from '@/lib/invoice-store-url';
import { createPublicClient } from '@/lib/supabase/public';
import { getPublishedProformaPolicyLinks } from './proforma-policy-selection';
import { getEnabledReceiptPolicyLinks } from './receipt-policy-selection';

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

export async function loadPublicProformaPolicyLinks(
  slug: string
): Promise<ProformaPolicyLinks | undefined> {
  try {
    const supabase = createPublicClient({
      clientInfo: 'baci-proforma-policy-links',
      timeoutMs: 1500,
    });
    const { data, error } = await supabase
      .from('merchants')
      .select('slug, template_id, pages, trust_profile')
      .eq('slug', slug)
      .eq('is_published', true)
      .maybeSingle();
    if (error || !data) return undefined;

    const links = getPublishedProformaPolicyLinks(data);
    if (!links) return undefined;
    const baseUrl = await resolveInvoiceStoreUrl(data.slug);
    return {
      terms: links.terms ? `${baseUrl}${links.terms}` : undefined,
      returns: links.returns ? `${baseUrl}${links.returns}` : undefined,
    };
  } catch {
    // Policy links are optional and must not prevent document delivery.
    return undefined;
  }
}
