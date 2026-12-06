'use client';

import { Clock, ShieldCheck, ShoppingBag } from 'lucide-react';
import Image from 'next/image';
import { formatCurrency as formatCurrencyForCode } from '@/lib/currency';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';

interface PayForMeOrderSummaryCardProps {
  data: PayForMeRequestPayload;
}

export function PayForMeOrderSummaryCard({
  data,
}: PayForMeOrderSummaryCardProps) {
  const formatAmount = (amount: number) =>
    formatCurrencyForCode(
      amount,
      data.merchant.country,
      undefined,
      data.currency
    );

  const expiryLabel = data.expires_at
    ? new Date(data.expires_at).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  return (
    <section
      aria-label="Order summary"
      className="rounded-3xl border border-store-border bg-store-background p-6 shadow-sm"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {data.merchant.logo_url ? (
            <Image
              src={data.merchant.logo_url}
              alt={data.merchant.business_name}
              width={40}
              height={40}
              unoptimized
              className="size-10 rounded-xl border border-store-border object-contain bg-white p-1"
            />
          ) : (
            <div className="flex size-10 items-center justify-center rounded-xl bg-store-primary/10 text-store-primary">
              <ShoppingBag className="size-5" aria-hidden="true" />
            </div>
          )}
          <div>
            <p className="text-sm font-bold text-store-background-text">
              {data.merchant.business_name}
            </p>
            <p className="text-xs text-store-background-text/55">
              Order #{data.order_number}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-store-primary/10 px-3 py-1 text-xs font-semibold text-store-primary">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          Pay for Me
        </span>
      </div>

      <h1 className="text-2xl font-bold tracking-tight text-store-background-text">
        {data.requester_display_name} wants you to pay for their order
      </h1>

      {data.note && (
        <blockquote className="mt-3 rounded-2xl border border-store-border bg-store-secondary px-4 py-3 text-sm italic text-store-background-text/80">
          &ldquo;{data.note}&rdquo;
        </blockquote>
      )}

      <ul className="mt-5 divide-y divide-store-border border-y border-store-border">
        {data.items.map((item) => (
          <li key={item.id} className="flex items-center gap-3.5 py-3.5">
            {item.image_url ? (
              <Image
                src={item.image_url}
                alt={item.name}
                width={56}
                height={56}
                unoptimized
                className="size-14 shrink-0 rounded-xl border border-store-border object-cover bg-store-secondary"
              />
            ) : (
              <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-store-border bg-store-secondary text-store-background-text/40">
                <ShoppingBag className="size-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-store-background-text">
                {item.name}
              </p>
              <p className="text-xs text-store-background-text/60">
                Qty {item.quantity}
                {item.variant_name ? ` · ${item.variant_name}` : ''}
              </p>
            </div>
            <p className="shrink-0 text-sm font-bold text-store-background-text">
              {formatAmount(item.price * item.quantity)}
            </p>
          </li>
        ))}
      </ul>

      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between text-store-background-text/65">
          <dt>Subtotal</dt>
          <dd>{formatAmount(data.subtotal)}</dd>
        </div>
        {data.shipping_fee > 0 && (
          <div className="flex justify-between text-store-background-text/65">
            <dt>Delivery</dt>
            <dd>{formatAmount(data.shipping_fee)}</dd>
          </div>
        )}
        {data.tax_amount > 0 && (
          <div className="flex justify-between text-store-background-text/65">
            <dt>Tax / VAT</dt>
            <dd>{formatAmount(data.tax_amount)}</dd>
          </div>
        )}
        {data.discount_amount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <dt>Discount</dt>
            <dd>-{formatAmount(data.discount_amount)}</dd>
          </div>
        )}
        {data.amount_paid > 0 && !data.is_paid && (
          <div className="flex justify-between text-emerald-700">
            <dt>Already paid</dt>
            <dd>-{formatAmount(data.amount_paid)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t border-store-border pt-3 text-base font-bold text-store-background-text">
          <dt>{data.is_paid ? 'Total Paid' : 'Amount to Pay'}</dt>
          <dd className="text-lg">
            {formatAmount(data.is_paid ? data.total : data.outstanding_balance)}
          </dd>
        </div>
      </dl>

      {expiryLabel && !data.is_paid && !data.is_cancelled && (
        <p className="mt-4 inline-flex items-center gap-1.5 text-xs text-store-background-text/55">
          <Clock className="size-3.5" aria-hidden="true" />
          {data.is_expired
            ? `Payment link expired on ${expiryLabel}`
            : `Payment link valid until ${expiryLabel}`}
        </p>
      )}
    </section>
  );
}
