import { Check, Copy, Link2, MessageCircle } from 'lucide-react';
import type { StorefrontOrderData as OrderData } from './fetch-storefront-order';
import type { PayerHandoff } from './order-success-payer-handoff';

/**
 * Payer handoff (Pay for Me only): displays the PII-safe shareable payment
 * link (with 1-click Copy Link + Share on WhatsApp) so the friend can open it
 * and choose Pay in Full or Pay in Installments. Falls back to bank transfer
 * details on legacy orders created without a payment link.
 */
export function OrderSuccessPayerHandoff({
  handoff,
  order,
  payerDetailsCopied,
  onCopied,
}: {
  handoff: PayerHandoff;
  order: OrderData;
  payerDetailsCopied: boolean;
  onCopied: (ok: boolean) => void;
}) {
  const {
    isPayForMeUnpaid,
    payerAmountText,
    payerDetailsText,
    payerName,
    payerOutstandingBalance,
    payerPaymentUrl,
    payerWhatsAppUrl,
    payerTransferAccount,
  } = handoff;
  if (!isPayForMeUnpaid || !payerDetailsText) {
    return null;
  }

  return (
    <div className="mb-8 rounded-2xl border border-store-border bg-store-secondary p-4 text-left">
      <div className="mb-2 flex items-center gap-2">
        <Link2
          size={15}
          aria-hidden="true"
          className="text-store-primary shrink-0"
        />
        <p className="text-xs font-bold uppercase tracking-widest text-store-background-text/60">
          {payerPaymentUrl
            ? `Payment link for ${payerName}`
            : `Payment details for ${payerName}`}
        </p>
      </div>

      {payerPaymentUrl ? (
        <>
          <p className="mb-3 text-xs leading-relaxed text-store-background-text/70">
            Send this secure link to {payerName}. They can choose to{' '}
            <strong className="font-semibold text-store-background-text">
              Pay in Full
            </strong>{' '}
            or{' '}
            <strong className="font-semibold text-store-background-text">
              Pay in Installments
            </strong>{' '}
            for{' '}
            <strong className="font-semibold text-store-background-text">
              {payerAmountText}
            </strong>
            . Valid for 72 hours.
          </p>
          <div className="mb-3 rounded-lg border border-store-border bg-store-background px-3 py-2.5 text-xs font-mono text-store-background-text break-all select-all">
            {payerPaymentUrl}
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              aria-label="Copy payment link to share with your payer"
              onClick={async () => {
                if (!navigator.clipboard?.writeText) {
                  onCopied(false);
                  return;
                }
                try {
                  await navigator.clipboard.writeText(payerPaymentUrl);
                  onCopied(true);
                } catch {
                  onCopied(false);
                }
              }}
              className="inline-flex flex-1 min-w-[140px] items-center justify-center gap-2 rounded-lg bg-store-primary px-4 py-2.5 text-sm font-bold text-store-primary-text hover:bg-store-primary/90 active:scale-[0.98]"
            >
              {payerDetailsCopied ? <Check size={16} /> : <Copy size={16} />}
              {payerDetailsCopied ? 'Link Copied' : 'Copy Payment Link'}
            </button>
            {payerWhatsAppUrl && (
              <a
                href={payerWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 min-w-[140px] items-center justify-center gap-2 rounded-lg border border-store-border bg-store-background px-4 py-2.5 text-sm font-bold text-store-background-text hover:bg-store-background/80 active:scale-[0.98]"
              >
                <MessageCircle size={16} aria-hidden="true" />
                Share on WhatsApp
              </a>
            )}
          </div>
        </>
      ) : (
        <>
          <dl className="rounded-lg border border-store-border bg-store-background px-3 py-2.5 text-sm text-store-background-text space-y-1">
            <div className="flex justify-between gap-4">
              <dt className="text-store-background-text/55">Amount due</dt>
              <dd className="font-bold text-store-background-text">
                {payerAmountText}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-store-background-text/55">Order</dt>
              <dd className="font-mono font-bold text-store-background-text">
                {order.order_number}
              </dd>
            </div>
            {payerTransferAccount && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-store-background-text/55">Bank</dt>
                  <dd className="font-bold text-store-background-text">
                    {payerTransferAccount.bank_name || 'See your order email'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-store-background-text/55">
                    Account name
                  </dt>
                  <dd className="font-bold text-store-background-text">
                    {payerTransferAccount.account_name ||
                      'See your order email'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-store-background-text/55">
                    Account number
                  </dt>
                  <dd className="font-mono font-bold text-store-background-text">
                    {payerTransferAccount.account_number}
                  </dd>
                </div>
              </>
            )}
          </dl>
          {!payerTransferAccount && payerOutstandingBalance > 0 && (
            <p className="mt-2 text-xs text-store-background-text/55">
              Your order email has the full payment instructions — forward them
              to {payerName} along with the amount above.
            </p>
          )}
          <button
            type="button"
            aria-label="Copy payment details to share with your payer"
            onClick={async () => {
              if (!navigator.clipboard?.writeText) {
                onCopied(false);
                return;
              }
              try {
                await navigator.clipboard.writeText(payerDetailsText);
                onCopied(true);
              } catch {
                onCopied(false);
              }
            }}
            className="mt-3 inline-flex items-center gap-2 rounded-lg bg-store-primary px-4 py-2.5 text-sm font-bold text-store-primary-text hover:bg-store-primary/90 active:scale-[0.98]"
          >
            {payerDetailsCopied ? <Check size={16} /> : <Copy size={16} />}
            {payerDetailsCopied ? 'Copied' : 'Copy details'}
          </button>
        </>
      )}
    </div>
  );
}
