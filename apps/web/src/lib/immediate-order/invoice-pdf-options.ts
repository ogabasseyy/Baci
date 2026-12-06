import type { InvoiceData } from '@/lib/invoice-generator';
import { PEPPOL_BIS_BILLING_COMPLIANCE_NOTE } from '@/lib/peppol-ubl-invoice';
import type { generateReceiptBlob } from '@/lib/receipt-pdf-generator';
import { loadPublicProformaPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';

export async function buildImmediateInvoicePdfOptions(
  invoice: InvoiceData,
  merchantSlug: string,
  logoDataUri: string | null,
  hasPeppolXml: boolean
): Promise<NonNullable<Parameters<typeof generateReceiptBlob>[2]>> {
  const isProforma = invoice.invoice_type_code === '325';
  return {
    buyerReference: invoice.buyer_reference,
    proformaPolicyLinks: isProforma
      ? await loadPublicProformaPolicyLinks(merchantSlug)
      : undefined,
    complianceNote: hasPeppolXml
      ? PEPPOL_BIS_BILLING_COMPLIANCE_NOTE
      : undefined,
    documentDate: invoice.issue_date,
    documentKind: isProforma ? 'proforma_invoice' : 'invoice',
    dueDate: invoice.due_date,
    firsCsid: invoice.firs_csid,
    firsIrn: invoice.firs_irn,
    invoiceTypeCode: invoice.invoice_type_code,
    invoiceNotes: invoice.notes,
    logoDataUri,
    paymentTerms: invoice.payment_terms,
    taxSubtotals: invoice.tax_subtotals,
  };
}
