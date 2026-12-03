import { type MerchantTrustProfileDraft, withDeadline } from '@baci/shared';
import type {
  DocumentPolicyLinks,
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

export async function loadPublicDocumentPolicyLinks(
  slug: string,
  timeoutMs = 1500
): Promise<DocumentPolicyLinks> {
  if (timeoutMs <= 0) return {};

  try {
    const deadline = Date.now() + timeoutMs;
    const supabase = createPublicClient({
      clientInfo: 'baci-document-policy-links',
      timeoutMs,
    });
    const { data, error } = await withDeadline(
      Promise.resolve(
        supabase
          .from('merchants')
          .select('slug, template_id, pages, trust_profile')
          .eq('slug', slug)
          .eq('is_published', true)
          .maybeSingle()
      ),
      deadline
    );
    if (error || !data) return {};

    const receipt = getEnabledReceiptPolicyLinks(data);
    const proforma = getPublishedProformaPolicyLinks(data);
    if (!receipt && !proforma) return {};

    const base = (
      await withDeadline(resolveInvoiceStoreUrl(data.slug), deadline)
    ).replace(/\/+$/, '');
    const absolute = (path?: string) => (path ? `${base}${path}` : undefined);
    return {
      ...(receipt
        ? {
            receiptPolicyLinks: {
              warranty: absolute(receipt.warranty),
              returns: absolute(receipt.returns),
            },
          }
        : {}),
      ...(proforma
        ? {
            proformaPolicyLinks: {
              terms: absolute(proforma.terms),
              returns: absolute(proforma.returns),
            },
          }
        : {}),
    };
  } catch {
    // The document can still be rendered when optional policy links are unavailable.
    return {};
  }
}

export async function loadPublicReceiptPolicyLinks(
  slug: string,
  timeoutMs?: number
): Promise<ReceiptPolicyLinks | undefined> {
  return (await loadPublicDocumentPolicyLinks(slug, timeoutMs))
    .receiptPolicyLinks;
}

export async function loadPublicProformaPolicyLinks(
  slug: string,
  timeoutMs?: number
): Promise<ProformaPolicyLinks | undefined> {
  return (await loadPublicDocumentPolicyLinks(slug, timeoutMs))
    .proformaPolicyLinks;
}
