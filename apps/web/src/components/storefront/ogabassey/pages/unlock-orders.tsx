'use client';

import { ArrowRight, Clock3, LockKeyhole, RefreshCw } from 'lucide-react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { resolveStorefrontPathHref } from '@/lib/storefront-path-prefix';
import type { ImeiRemediationOrder } from './imei-remediation-api';
import { useUnlockOrdersPolling } from './use-unlock-orders-polling';

const NGN_FORMATTER = new Intl.NumberFormat('en-NG', {
  currency: 'NGN',
  maximumFractionDigits: 0,
  style: 'currency',
});

function amount(order: ImeiRemediationOrder) {
  if (order.paymentCurrency === 'USDT' && order.amountUsdt !== null) {
    return `${order.amountUsdt.toFixed(2)} USDT`;
  }
  return order.amountNgn === null ? '—' : NGN_FORMATTER.format(order.amountNgn);
}

function statusLabel(status: string) {
  return status
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function OgabasseyUnlockOrders() {
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath ?? '';
  const merchantSlug = merchantContext?.merchant?.slug;
  const { error, loading, orders, pollingPaused, restartPolling } =
    useUnlockOrdersPolling(merchantSlug);

  return (
    <main className="min-h-[70vh] bg-[var(--store-background,#f9fafb)] px-4 pt-9 pb-20 text-store-background-text sm:px-6 sm:pt-14">
      <div className="mx-auto max-w-4xl">
        <div className="flex flex-wrap items-end justify-between gap-5 border-b border-store-border pb-7">
          <div>
            <span className="mb-4 inline-flex size-12 items-center justify-center rounded-xl bg-store-background-text/5">
              <LockKeyhole aria-hidden="true" size={22} />
            </span>
            <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
              Unlock orders
            </h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed">
              Follow your carrier unlock here. We’ll also notify you when your
              order finishes.
            </p>
          </div>
          <a
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-store-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-4"
            href={resolveStorefrontPathHref(basePath, '/imei-check')}
          >
            New check <ArrowRight size={16} aria-hidden="true" />
          </a>
        </div>

        {error || pollingPaused ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--store-border,#e5e7eb)] bg-[var(--ogabassey-surface)] px-4 py-3 text-sm">
            <span className="text-store-background-text/80">
              {error ?? 'Auto-refresh paused after checking for updates.'}
            </span>
            <button
              className="font-bold text-[var(--store-primary,#dc2626)] underline"
              onClick={restartPolling}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {loading ? (
          <div
            aria-label="Loading unlock orders"
            className="mt-8 flex justify-center rounded-2xl border border-[var(--store-border,#e5e7eb)] bg-[var(--ogabassey-surface)] p-12"
            role="status"
          >
            <RefreshCw aria-hidden="true" className="motion-safe:animate-spin" />
          </div>
        ) : error && orders.length === 0 ? (
          <p
            className="mt-6 rounded-xl border border-store-border bg-[var(--ogabassey-surface)] p-5 text-sm"
            role="alert"
          >
            Unlock order history is temporarily unavailable.
          </p>
        ) : orders.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-[var(--store-border,#e5e7eb)] bg-[var(--ogabassey-surface)] p-8 text-center">
            <h2 className="font-bold text-[var(--ogabassey-surface-text)]">
              No unlock orders yet
            </h2>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed">
              Eligible clean carrier-unlock options appear after a device check.
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {orders.map((order) => (
              <article
                className="rounded-2xl border border-[var(--store-border,#e5e7eb)] bg-[var(--ogabassey-surface)] p-5 sm:p-7"
                key={order.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ogabassey-surface-text)]">
                      {order.carrier || 'Carrier unlock'}
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-[var(--ogabassey-surface-text)]">
                      {order.deviceModel || 'Device unlock'}
                    </h2>
                  </div>
                  <span className="rounded-full bg-[var(--store-option-secondary,#f3f4f6)] px-3 py-1 text-xs font-bold text-[var(--store-secondary-text,#111827)]">
                    {statusLabel(order.status)}
                  </span>
                </div>
                <dl className="mt-5 grid gap-3 border-t border-store-border pt-5 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-store-background-text/70">
                      Paid
                    </dt>
                    <dd className="font-bold text-[var(--ogabassey-surface-text)]">
                      {amount(order)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-store-background-text/70">
                      Turnaround
                    </dt>
                    <dd className="font-bold text-[var(--ogabassey-surface-text)]">
                      {order.turnaround || 'Carrier estimate pending'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-store-background-text/70">
                      Updated
                    </dt>
                    <dd className="font-bold text-[var(--ogabassey-surface-text)]">
                      {new Date(order.updatedAt).toLocaleDateString('en-NG')}
                    </dd>
                  </div>
                </dl>
                {order.customerMessage ? (
                  <p className="mt-4 flex gap-2 rounded-xl bg-[var(--store-option-secondary,#f9fafb)] p-3 text-sm text-[var(--store-secondary-text,#111827)]">
                    <Clock3 aria-hidden="true" className="shrink-0" size={17} />
                    {order.customerMessage}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
