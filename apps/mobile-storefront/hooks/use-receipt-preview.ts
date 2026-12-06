/** Opens the shared receipt or invoice preview after order and merchant data load. */

import type {
  ReceiptDocumentKind,
  ReceiptMerchant,
  ReceiptOrder,
} from '@baci/shared';
import {
  generateReceiptHtml,
  resolveInvoiceTypeCode,
  resolveReceiptDocumentKind,
  showMerchantBankDetails,
} from '@baci/shared';
import {
  isManualOrderRecord,
  itemizeReceiptAssurance,
} from '@baci/shared/receipt';
import { useState } from 'react';
import type { ReceiptListItem } from '@/types/receipt';
import { selectReceiptCompletionDate } from './receipt-completion-date';
import { isPromotedManualReceipt } from './receipt-promotion-gates';
import { useMerchantReceiptInfo, useReceiptDetail } from './use-receipts';

export interface ReceiptPreviewOptions {
  /**
   * Explicit document kind for the generated HTML. Order-success passes
   * `proforma` for unpaid invoice orders so the opened artifact matches
   * the "View / Download Proforma Invoice" action that opened it.
   */
  documentKind?: ReceiptDocumentKind;
}

export function useReceiptPreview(options: ReceiptPreviewOptions = {}) {
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const {
    data: merchantInfo,
    isStale: merchantInfoIsStale,
    refetch: refreshMerchantInfo,
  } = useMerchantReceiptInfo();

  // null disables the detail query while idle
  const { data: receiptDetail, isFetched: detailFetched } =
    useReceiptDetail(selectedOrderId);

  // The preview is open once the detail data for the selected order arrives.
  const isOpen =
    selectedOrderId !== null &&
    !!receiptDetail &&
    !!merchantInfo &&
    receiptDetail.id === selectedOrderId;

  // A validation-failed detail resolves null (fail closed): stop the
  // spinner instead of hanging on a preview that will never open. This
  // also releases fetch errors, which settle without data the same way.
  const detailFailedClosed =
    selectedOrderId !== null && detailFetched && receiptDetail == null;

  let html = '';
  let isPaid = false;
  // The effective kind behind the generated artifact, mirroring the
  // generator's own resolution (paid always renders the commercial
  // receipt, even with a stale proforma kind). Returned so the modal
  // chrome (title/share labels) reads from the same value the artifact
  // was built with — never a second local derivation that can disagree
  // with it.
  let documentKind: ReceiptDocumentKind = 'invoice';
  if (isOpen) {
    // A fully-covered manual balance is a receipt in substance even under
    // a non-paid label: the generator infers the document from
    // payment_status, so normalize the renderer input like web does —
    // otherwise the app link on an emailed receipt opens the same order
    // as an invoice. Promotion details live in receipt-promotion-gates.
    // Typeof-guarded: a corrupt numeric status must fail closed to '',
    // never throw on .trim() (the detail fetch only warns on schema
    // failure, so numbers can reach here at runtime).
    const normalizeStatus = (value: unknown) =>
      typeof value === 'string'
        ? (value.trim().toLowerCase().replace(/\s+/g, '_') ?? '')
        : '';
    // Promotion comes from the single mobile gate the receipts-list
    // fail-closed fetch consumes too: a row that previews as an invoice
    // can never hard-fail detail load like a paid order, and a promoted
    // row always fails closed on transaction errors instead of misdating.
    const isManualOrder = isManualOrderRecord({
      recordedByUserId: receiptDetail.recorded_by_user_id,
      importJobId: receiptDetail.import_job_id,
      externalSource: receiptDetail.external_source,
    });
    const isManualReceipt = isPromotedManualReceipt({
      recordedByUserId: receiptDetail.recorded_by_user_id,
      importJobId: receiptDetail.import_job_id,
      externalSource: receiptDetail.external_source,
      paymentStatus: receiptDetail.payment_status,
      shippingStatus: receiptDetail.shipping_status,
      total: receiptDetail.total,
      subtotal: receiptDetail.subtotal,
      shippingFee: receiptDetail.shipping_fee,
      taxAmount: receiptDetail.tax_amount,
      discountAmount: receiptDetail.discount_amount,
      amountPaid: receiptDetail.amount_paid,
      currency: receiptDetail.currency,
      items: receiptDetail.items,
      payments: receiptDetail.transactions,
    });
    // Legacy spellings ('Paid', ' paid ') count like web's normalized
    // comparison, so the preview agrees with archive/download labels.
    const isPaidReceipt =
      (!isManualOrder &&
        normalizeStatus(receiptDetail.payment_status) === 'paid') ||
      isManualReceipt;
    // Archive callers open by order id without an explicit kind: derive
    // it from the loaded order through the shared server rule so a
    // never-paid invoice keeps its proforma labeling instead of falling
    // back to the generic commercial "Invoice" — while an explicit
    // stored type code (e.g. 381) survives the derivation untouched.
    // Matches the success-screen classification: only invoices with no
    // prior-payment evidence (never paid, refunded, partially paid, or
    // wallet/savings credited) are proforma.
    const resolvedTypeCode = resolveInvoiceTypeCode({
      paymentMethod: receiptDetail.payment_method,
      isPaid: isPaidReceipt,
      wasPaid: normalizeStatus(receiptDetail.payment_status) === 'refunded',
      paymentStatus: receiptDetail.payment_status,
      amountPaid: receiptDetail.amount_paid,
      storedTypeCode: receiptDetail.invoice_type_code,
    });
    const derivedDocumentKind =
      options.documentKind ??
      (resolvedTypeCode === '325' ? 'proforma' : undefined);
    documentKind = resolveReceiptDocumentKind(
      isPaidReceipt,
      derivedDocumentKind
    );
    // Same NGN-only rule as the web document builders: a
    // foreign-currency preview must not print the untyped naira account
    // beside a dollar-denominated balance. The renderer prefers the
    // order-level virtual account, so the guard must cover it — not just
    // the merchant fallback below.
    // Paid receipts are dated by the completing payment like the emailed
    // PDF and account download — never by a stale invoice issue date.
    // Shared with the receipts list so both date from one selector.
    const completionDate =
      documentKind === 'receipt'
        ? selectReceiptCompletionDate(receiptDetail.transactions)
        : null;
    const showBankDetails = showMerchantBankDetails(receiptDetail.currency);
    const orderData: ReceiptOrder = {
      order_number: receiptDetail.order_number,
      created_at: receiptDetail.created_at,
      transaction_date: completionDate ?? receiptDetail.transaction_date,
      invoice_issue_date:
        documentKind === 'receipt' ? null : receiptDetail.invoice_issue_date,
      // Null currency displays as NGN, the generator's own default.
      currency: receiptDetail.currency ?? 'NGN',
      total: receiptDetail.total,
      subtotal: receiptDetail.subtotal,
      shipping_fee: receiptDetail.shipping_fee,
      tax_amount: receiptDetail.tax_amount,
      discount_amount: receiptDetail.discount_amount,
      amount_paid: receiptDetail.amount_paid,
      balance: receiptDetail.balance,
      // A gate-rejected paid label must not reach the renderer: the
      // generator derives Receipt from payment_status directly, so a
      // stored 'paid' the promotion gate demoted would print a Receipt
      // the modal, card, and sender all call an invoice. Demote the
      // renderer input to 'unpaid' to match the classified kind.
      payment_status: isPaidReceipt
        ? 'paid'
        : normalizeStatus(receiptDetail.payment_status) === 'paid'
          ? 'unpaid'
          : receiptDetail.payment_status,
      // Validated VAT subtotals ride the detail for gated deliverable
      // invoices so the preview renders the breakdown the email shows.
      tax_subtotals: receiptDetail.tax_subtotals ?? null,
      payment_method: receiptDetail.payment_method,
      // Invoice-only terms/notes/FIRS mirror the emailed attachment.
      invoice_note: receiptDetail.invoice_note,
      notes: receiptDetail.notes,
      payment_due_date: receiptDetail.payment_due_date,
      payment_terms: receiptDetail.payment_terms,
      buyer_reference: receiptDetail.buyer_reference,
      firs_irn: receiptDetail.firs_irn,
      firs_csid: receiptDetail.firs_csid,
      is_credit_order: receiptDetail.is_credit_order,
      billing_company_name: receiptDetail.billing_company_name ?? null,
      // Null names are sender-permitted (email fallback there): the
      // generator renders the name unconditionally, so fall back here too
      // instead of crashing on the schema-nullable field.
      customer_name:
        receiptDetail.customer_name ||
        receiptDetail.customer_email ||
        'Customer',
      customer_email: receiptDetail.customer_email,
      customer_phone: receiptDetail.customer_phone,
      // The detail schema accepts explicit null locality (mobile-admin's
      // "same as customer" persists nulls); the generator types locality
      // as optional strings, so normalize null to absent — the renderer
      // falsy-filters both identically. Legacy mobile-admin aliases map
      // exactly like the email builder, or the preview drops the street
      // and postcode the emailed PDF displays.
      shipping_address: receiptDetail.shipping_address && {
        ...receiptDetail.shipping_address,
        address_line1:
          receiptDetail.shipping_address.address_line1 ||
          receiptDetail.shipping_address.address ||
          undefined,
        city: receiptDetail.shipping_address.city ?? undefined,
        state: receiptDetail.shipping_address.state ?? undefined,
        address_line2:
          receiptDetail.shipping_address.address_line2 ?? undefined,
        country: receiptDetail.shipping_address.country ?? undefined,
        postal_code:
          receiptDetail.shipping_address.postal_code ||
          receiptDetail.shipping_address.postalCode ||
          undefined,
      },
      virtual_account: showBankDetails ? receiptDetail.virtual_account : null,
      // Null entries are dropped before generation: the generator
      // dereferences every item, so a corrupt row must degrade to fewer
      // lines, never crash the render. Then itemize the premium like the
      // emailed PDF, web preview, and download so the receipt lines
      // reconcile with the displayed total. (ASSURANCE_LINE_NAME is the
      // shared canonical name; mobile cannot import apps/web.)
      items: itemizeReceiptAssurance(
        (Array.isArray(receiptDetail.items) ? receiptDetail.items : [])
          .filter((item) => item != null && typeof item === 'object')
          .map((item) => ({
            ...item,
            line_id: item.line_id ?? undefined,
            line_extension_amount: item.line_extension_amount ?? undefined,
          }))
      ),
      transactions: receiptDetail.transactions?.map((tx) => ({
        ...tx,
        transaction_type:
          tx.transaction_type === 'payment' || tx.transaction_type === 'refund'
            ? tx.transaction_type
            : undefined,
      })),
    };

    const merchant: ReceiptMerchant = {
      business_name: merchantInfo.business_name,
      logo_url: merchantInfo.logo_url,
      email: merchantInfo.email,
      phone: merchantInfo.phone,
      support_email: merchantInfo.support_email,
      support_phone: merchantInfo.support_phone,
      business_address: merchantInfo.business_address,
      cac_rc_number: merchantInfo.cac_rc_number,
      tax_identification_number: merchantInfo.tax_identification_number,
      legal_entity_name: merchantInfo.legal_entity_name,
      brand_colors: merchantInfo.brand_colors ?? undefined,
      vat_registration_status: merchantInfo.vat_registration_status,
      vat_rate: merchantInfo.vat_rate,
      bank_code: showBankDetails ? merchantInfo.bank_code : null,
      bank_account_number: showBankDetails
        ? merchantInfo.bank_account_number
        : null,
      bank_name: showBankDetails ? merchantInfo.bank_name : null,
      bank_account_name: showBankDetails
        ? merchantInfo.bank_account_name
        : null,
      social_media: merchantInfo.social_media,
      pages: merchantInfo.pages,
    };

    // Optional policy links may have been disabled since the last fetch.
    // Open from cached merchant details while fresh links load.
    html = generateReceiptHtml(orderData, merchant, {
      documentKind,
      receiptPolicyLinks: merchantInfoIsStale
        ? undefined
        : merchantInfo.receipt_policy_links,
      proformaPolicyLinks: merchantInfoIsStale
        ? undefined
        : merchantInfo.proforma_policy_links,
    });
    isPaid = isPaidReceipt;
  }

  const openPreviewByOrderId = (orderId: string) => {
    if (merchantInfo && merchantInfoIsStale) {
      void refreshMerchantInfo({ cancelRefetch: false });
    }
    setSelectedOrderId(orderId);
  };
  const openPreview = (item: ReceiptListItem) => openPreviewByOrderId(item.id);
  const closePreview = () => setSelectedOrderId(null);

  return {
    isLoading: selectedOrderId !== null && !isOpen && !detailFailedClosed,
    isOpen,
    html,
    isPaid,
    documentKind,
    openPreview,
    openPreviewByOrderId,
    closePreview,
  };
}
