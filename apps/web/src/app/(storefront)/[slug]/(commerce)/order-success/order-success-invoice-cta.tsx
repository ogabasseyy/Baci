import { Download, Loader2, Mail } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import type { StorefrontOrderData as OrderData } from './fetch-storefront-order';
import { resolvePaidInvoiceDocument } from './order-success-presentation';

const PRIMARY_CTA_CLASS =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-store-primary px-6 py-4 font-bold text-store-primary-text transition-colors hover:bg-store-primary/90';

const CTA_CLASS =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl border border-store-border bg-store-background px-6 py-4 font-bold text-store-background-text transition-colors hover:bg-store-secondary';

/**
 * Download a proforma directly when the order has a tracking token.
 * Signed-in customers can also find documents in their receipts archive.
 */
export function OrderSuccessInvoiceCta({
  archiveHref,
  isAuthed,
  isDelivered,
  isInvoice,
  isPreparationExhausted = false,
  merchantSlug,
  order,
}: {
  archiveHref: Route;
  isAuthed: boolean;
  /**
   * Server-observed terminal delivery (notification_delivered): invoice
   * artifacts and email send in after(), after the first lookup. Claiming
   * "sent" before the flag lands races delivery — and a failed delivery
   * would leave a permanently false instruction for a guest with no
   * authenticated download fallback.
   */
  isDelivered: boolean;
  isInvoice: boolean;
  /**
   * True once the bounded order-refresh loop finishes without observing
   * terminal delivery, so a stalled email never permanently blocks access
   * to the fallback proforma PDF.
   */
  isPreparationExhausted?: boolean;
  merchantSlug?: string | null;
  order: OrderData | null;
}) {
  const canUseAccountDocument =
    isAuthed && order?.account_document_eligible !== false;
  let proformaHref: string | undefined;
  if (isInvoice && order?.id && merchantSlug) {
    if (canUseAccountDocument) {
      proformaHref = `/api/storefront/account/orders/${order.id}/invoice?merchantSlug=${encodeURIComponent(merchantSlug)}`;
    } else if (order.tracking_token) {
      proformaHref = `/api/storefront/orders/${order.id}/invoice?merchant_slug=${encodeURIComponent(merchantSlug)}&token=${encodeURIComponent(order.tracking_token)}`;
    }
  }
  // Hold the direct proforma PDF download while the background worker is
  // still provisioning the Paystack DVA / invoice artifacts in after(). Once
  // delivery lands, a virtual account is attached, or the bounded poll
  // budget exhausts, unlock the download link so the PDF matches the email.
  const isWaitingForProformaArtifacts =
    isInvoice &&
    !isDelivered &&
    !order?.virtual_account &&
    !isPreparationExhausted;
  const proformaDownload = proformaHref ? (
    isWaitingForProformaArtifacts ? (
      <button
        type="button"
        disabled
        aria-busy="true"
        className={`${PRIMARY_CTA_CLASS} cursor-not-allowed opacity-70`}
      >
        <Loader2 size={18} className="animate-spin" />
        Preparing Proforma Invoice PDF…
      </button>
    ) : (
      <a
        href={proformaHref}
        rel="noreferrer"
        referrerPolicy="no-referrer"
        className={PRIMARY_CTA_CLASS}
      >
        <Download size={18} />
        Download Proforma Invoice PDF
      </a>
    )
  ) : null;

  if (!canUseAccountDocument) {
    const recipient = order?.customer_email || 'your email';
    // Only the proforma lane is delivery-gated: its artifacts build in
    // after(), after the first lookup. Other methods keep their existing
    // copy (unchanged behavior, out of scope for the delivery race).
    const emailNotice =
      isInvoice && !isDelivered
        ? `Your proforma invoice PDF is being prepared — we'll email it to ${recipient} as soon as it's ready.`
        : isInvoice
          ? `Your proforma invoice PDF was sent to ${recipient}.`
          : `Your order confirmation was sent to ${recipient}.`;

    return (
      <div className="flex flex-col gap-3">
        {proformaDownload}
        <div className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-store-border bg-store-secondary px-6 py-4 text-sm font-medium text-store-background-text/55">
          <Mail size={18} />
          {emailNotice}
        </div>
      </div>
    );
  }
  if (proformaDownload) return proformaDownload;

  if (!isInvoice && order?.id && merchantSlug) {
    const paidDocument = resolvePaidInvoiceDocument({ order });
    return (
      <a
        href={`/api/storefront/account/orders/${order.id}/${paidDocument.kind}?merchantSlug=${encodeURIComponent(merchantSlug)}`}
        className={CTA_CLASS}
      >
        <Download size={18} />
        {paidDocument.label}
      </a>
    );
  }
  return (
    <Link
      href={archiveHref}
      className={isInvoice ? PRIMARY_CTA_CLASS : CTA_CLASS}
    >
      <Download size={18} />
      {isInvoice ? 'View Proforma Invoice' : 'Download Commercial Invoice PDF'}
    </Link>
  );
}
