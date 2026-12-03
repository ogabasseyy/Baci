import type { MerchantTrustProfileDraft } from '@baci/shared';
import type { buildStorefrontAccountDocumentBundle } from '@/lib/storefront-account-document-bundle';
import { resolveReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import type { PaidOrderAmendmentStatus } from '@/schemas/order-amendment-document';

interface FinalizeAccountDocumentInput {
  bundle: ReturnType<typeof buildStorefrontAccountDocumentBundle>;
  orderNumber: string;
  documentNumber?: number | null;
  amendment?: PaidOrderAmendmentStatus | null;
  merchantSlug: string;
  trustProfile?: MerchantTrustProfileDraft | null;
  includeReceiptPolicyLinks?: boolean;
}

export async function finalizeAccountDocument({
  bundle,
  orderNumber,
  documentNumber,
  amendment,
  merchantSlug,
  trustProfile,
  includeReceiptPolicyLinks,
}: FinalizeAccountDocumentInput) {
  if (documentNumber) {
    bundle.invoiceData.invoice_number += `-R${documentNumber}`;
    bundle.receiptOrder.order_number += `-R${documentNumber}`;
    bundle.invoiceData.notes = `Revised invoice R${documentNumber} for order ${orderNumber}`;
  } else if (amendment) {
    bundle.invoiceData.notes = 'Archived copy of the original order';
  }

  const receiptPolicyLinks =
    includeReceiptPolicyLinks && bundle.order.receipt_eligible
      ? await resolveReceiptPolicyLinks(merchantSlug, trustProfile).catch(
          () => undefined
        )
      : undefined;
  return {
    ...bundle,
    ...(receiptPolicyLinks ? { receiptPolicyLinks } : {}),
    order: { ...bundle.order, ...(amendment ? { amendment } : {}) },
  };
}
