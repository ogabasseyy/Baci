import { DocumentPolicyLinksSchema, withTimeout } from '@baci/shared';
import { apiClient } from '@/lib/api-client';

const RECEIPT_POLICY_TIMEOUT_MS = 1500;

export async function loadOrderReceiptPolicyLinks(slug: string) {
  try {
    const data = await withTimeout(
      apiClient(
        `/api/storefront/${encodeURIComponent(slug)}/receipt-policy-links`,
        { requiresAuth: false, timeout: RECEIPT_POLICY_TIMEOUT_MS }
      ),
      RECEIPT_POLICY_TIMEOUT_MS
    );
    return DocumentPolicyLinksSchema.safeParse(data).data;
  } catch {
    console.debug('[OrderDetails] Optional document policy links unavailable');
    return undefined;
  }
}
