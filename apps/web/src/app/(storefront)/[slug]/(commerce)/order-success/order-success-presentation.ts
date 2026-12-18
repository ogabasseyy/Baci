import { hasImportProvenance } from '@/lib/storefront-account-document-eligibility';
import type { StorefrontOrderData as OrderData } from './fetch-storefront-order';

/**
 * Invoice-method detection stays true after payment so a paid invoice
 * order keeps its commercial (380) document action; proforma
 * presentation is unpaid-only, matching resolveInvoiceTypeCode. A
 * refunded or partially paid invoice accepted money, so it keeps the
 * commercial presentation too — never "Proforma Invoice Ready". The
 * same prior-payment evidence as the invoice-type resolver: wallet,
 * savings, or partial-payment credit recorded in a positive
 * amount_paid while the status stays unpaid/pending is accepted value,
 * so the document is commercial even before the status flips.
 */
/**
 * True for terminally cancelled orders in either status column and
 * either spelling. Cancelled orders show no payment document actions:
 * the server will not fulfill the lookup token, and any proforma/QR
 * rendered now would describe an order that cannot be paid.
 */
export function isCancelledOrderStatus(
  value: string | null | undefined
): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized === 'cancelled' || normalized === 'canceled';
}

export function resolveInvoicePresentation({
  order,
  type,
}: {
  order: OrderData | null;
  type: string | null;
}): { isCancelled: boolean; isInvoice: boolean; isInvoiceMethod: boolean } {
  // The `type` query value is caller-controlled: once the order loads, the
  // stored payment method rules — otherwise `?type=invoice` dresses any
  // pending order (Paystack, bank transfer, …) in proforma copy and
  // invoice downloads. The hint only applies pre-load (order null).
  const isInvoiceMethod = order
    ? order.payment_status === 'invoice' || order.payment_method === 'invoice'
    : type === 'invoice';
  const creditedAmount = Number(order?.amount_paid ?? 0);
  const hasPriorPayment = Number.isFinite(creditedAmount) && creditedAmount > 0;
  const isCancelled =
    isCancelledOrderStatus(order?.payment_status) ||
    isCancelledOrderStatus(order?.shipping_status);
  const isInvoice =
    isInvoiceMethod &&
    order?.payment_status !== 'paid' &&
    order?.payment_status !== 'refunded' &&
    order?.payment_status !== 'partially_paid' &&
    !hasPriorPayment &&
    !isCancelled;
  return { isCancelled, isInvoice, isInvoiceMethod };
}

/**
 * Paid invoice-method document: the receipts archive computes
 * current_document_kind as receipt once a paid order has shipped or
 * been delivered, so this CTA must promise and link exactly the
 * document the archive offers — a receipt download for shipped /
 * delivered orders, the commercial invoice otherwise. Unpaid orders
 * are proforma and never reach this resolver's consumers.
 */
export function resolvePaidInvoiceDocument({
  order,
}: {
  order: OrderData | null;
}): { kind: 'invoice' | 'receipt'; label: string } {
  // Same eligibility as getCurrentDocumentKind
  // (storefront-account-document-eligibility, the receipts archive authority):
  // every paid imported historical order is receipt-eligible regardless
  // of shipping status; other paid orders need shipped/delivered.
  const isPaid = order?.payment_status?.trim().toLowerCase() === 'paid';
  const isImportedHistoricalOrder = hasImportProvenance({
    externalSource: order?.external_source,
    importJobId: order?.import_job_id,
  });
  const shippedOrDelivered = ['shipped', 'delivered'].includes(
    order?.shipping_status?.trim().toLowerCase() ?? ''
  );
  if (isPaid && (isImportedHistoricalOrder || shippedOrDelivered)) {
    return { kind: 'receipt', label: 'Download Receipt PDF' };
  }
  return { kind: 'invoice', label: 'Download Commercial Invoice PDF' };
}

export function buildOrderSuccessCopy({
  hasExpiredLinkState = false,
  hasRecoveryState,
  hasValidatedOrder,
  isDelivered,
  isInvoice,
  isPayForMeUnpaid,
  payerName,
}: {
  hasExpiredLinkState?: boolean;
  hasRecoveryState: boolean;
  hasValidatedOrder: boolean;
  /**
   * Server-confirmed artifact delivery (notification_delivered). The
   * invoice after() may still be generating the PDF when this page
   * first renders — or may have failed — so undelivered proformas use
   * pending wording (matching the delivery-gated CTA) instead of
   * claiming a sent email.
   */
  isDelivered: boolean;
  isInvoice: boolean;
  isPayForMeUnpaid: boolean;
  payerName: string;
}): { description: string; heading: string } {
  const isDeliveredInvoice = isInvoice && isDelivered;
  const heading = hasValidatedOrder
    ? isPayForMeUnpaid
      ? 'Share the Payment Details'
      : isInvoice
        ? isDelivered
          ? 'Proforma Invoice Ready!'
          : 'Preparing Your Proforma Invoice'
        : 'Order Confirmed!'
    : hasExpiredLinkState
      ? 'Confirmation link expired'
      : hasRecoveryState
        ? 'We could not confirm this order yet'
        : 'Finalizing your order';
  const description = hasValidatedOrder
    ? isPayForMeUnpaid
      ? `Send the payment details below to ${payerName} — your order will be processed once payment is received.`
      : isDeliveredInvoice
        ? 'We have prepared your proforma invoice and sent it to your email. Share it with your company or procurement team.'
        : isInvoice
          ? 'Your proforma invoice PDF is being prepared — this page will update once it is ready and emailed to you.'
          : 'Thank you for your purchase. Your order has been received.'
    : hasExpiredLinkState
      ? 'For your privacy, order details are hidden when this link is reopened without its private token. Check your email for your confirmation or invoice, or track your order below.'
      : hasRecoveryState
        ? 'We could not validate this order from the current link. You can return to checkout or keep shopping while we sort it out.'
        : 'We are validating your order details now. This page will update as soon as your confirmation is ready.';
  return { description, heading };
}

export function buildGoogleReviewProducts(
  order: OrderData | null
): Array<{ gtin: string }> {
  return (
    order?.items
      .map((item) => item.gtin?.trim())
      .filter((gtin): gtin is string => Boolean(gtin))
      .map((gtin) => ({ gtin })) ?? []
  );
}
