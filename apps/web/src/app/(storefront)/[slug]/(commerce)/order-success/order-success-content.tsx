'use client';

import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { GoogleCustomerReviews } from '@/components/analytics/google-customer-reviews';
import { useStorefrontCustomerSession } from '@/components/storefront/ogabassey/pages/checkout/hooks/use-storefront-customer-session';
import { useCurrencyWithCountry } from '@/hooks/use-currency';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { usePrivateSearchParamsState } from '@/hooks/use-private-search-params';
import { asRoute } from '@/lib/routes';
import {
  fetchStorefrontOrderData,
  type StorefrontOrderData as OrderData,
} from './fetch-storefront-order';
import { OrderSuccessGoogleReviewLink } from './order-success-google-review-link';
import { OrderSuccessInvoiceCta } from './order-success-invoice-cta';
import { OrderSuccessNavigationLink } from './order-success-navigation-link';
import { OrderSuccessOrderSummary } from './order-success-order-summary';
import { buildPayerHandoff } from './order-success-payer-handoff';
import { OrderSuccessPayerHandoff } from './order-success-payer-handoff-view';
import {
  buildGoogleReviewProducts,
  buildOrderSuccessCopy,
  resolveInvoicePresentation,
} from './order-success-presentation';
import { OrderSuccessRecoveryAction } from './order-success-recovery-action';
import { OrderSuccessRemainingCartSlot } from './order-success-remaining-cart-slot';
import { OrderSuccessStatusIcon } from './order-success-status-icon';
import { OrderSuccessTrackLink } from './order-success-track-link';
import { useBnplSettlement } from './use-bnpl-settlement';
import { useInvoiceGeneratedCapture } from './use-invoice-generated-capture';
import { usePayformeHandoffRefresh } from './use-payforme-handoff-refresh';
import '@/components/storefront/ogabassey/pages/post-purchase.css';

// Default to 5 days for delivery logic if not available
const DELIVERY_ESTIMATE_MS = 5 * 24 * 60 * 60 * 1000;

export function OrderSuccessContent() {
  // `isReady` is false while hydrating a reloaded link, before the stashed
  // order id/token are readable; showing "order not found" then is wrong.
  const { searchParams, isReady } = usePrivateSearchParamsState();
  const orderId = searchParams.get('orderId');
  const orderToken =
    searchParams.get('trackingToken') || searchParams.get('token');
  // Guest orders confirmed via email-only lookup (no tracking token) pass
  // the email through so the order fetch below can still authenticate.
  const lookupEmail = searchParams.get('email');
  const _type = searchParams.get('type');
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath;
  const merchant = merchantContext?.merchant;
  const { formatCurrency } = useCurrencyWithCountry(
    merchant?.country,
    merchant?.payout_currency
  );
  // AuthContext (useAuthSafe) only mounts in dashboard/platform trees —
  // it is always null on the storefront and cannot distinguish a guest
  // from a signed-in customer. Resolve the storefront cookie session
  // explicitly: invoice downloads render only for an authenticated
  // customer, and guests deterministically get the email notice (the
  // download endpoints still enforce ownership server-side).
  const customerSession = useStorefrontCustomerSession(
    merchant?.slug ?? undefined
  );

  const [order, setOrder] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [payerDetailsCopied, setPayerDetailsCopied] = useState(false);
  const [estimatedDeliveryDate, setEstimatedDeliveryDate] = useState<string>();

  // Helper for dynamic links
  const getHref = (path: string) =>
    path.startsWith('http')
      ? path
      : path === '/'
        ? basePath || '/'
        : `${basePath || ''}${path}`;

  useEffect(() => {
    if (!isReady || !orderId) {
      return;
    }

    // Same-route navigation (order A → order B) reuses this component
    // without remounting: clear the rendered order so A's details —
    // especially the Pay for Me payer handoff — are never shown or
    // copied under B's URL while B's lookup is in flight or fails.
    setOrder(null);
    setPayerDetailsCopied(false);
    setLoading(true);
    let cancelled = false;
    fetchStorefrontOrderData(
      orderId,
      merchant?.slug,
      orderToken,
      lookupEmail
    ).then((data) => {
      // A superseded lookup resolving late must not overwrite the
      // current identity's state (or suppress its loading UI).
      if (cancelled) {
        return;
      }
      if (data) {
        setEstimatedDeliveryDate(
          new Date(Date.now() + DELIVERY_ESTIMATE_MS)
            .toISOString()
            .split('T')[0]
        );
        setOrder(data);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isReady, orderId, merchant?.slug, orderToken, lookupEmail]);

  useBnplSettlement({
    checkoutType: _type,
    orderId,
    orderToken,
    merchantSlug: merchant?.slug,
    referenceParam: searchParams.get('reference'),
    credpalRefParam: searchParams.get('credpalRef'),
    loading,
    order,
    setOrder,
  });

  const isLoading = !isReady || (loading && Boolean(orderId));
  const hasValidatedOrder = Boolean(order);
  const hasRecoveryState = !isLoading && !hasValidatedOrder;
  const hasExpiredLinkState =
    hasRecoveryState && Boolean(orderId) && !orderToken && !lookupEmail;
  // Keep the unpaid proforma confirmation focused on its download. The
  // tracking action remains for paid and partially paid invoice orders.
  const { isCancelled, isInvoice, isInvoiceMethod } =
    resolveInvoicePresentation({
      order,
      type: _type,
    });
  const payerHandoff = buildPayerHandoff({
    merchantCountry: merchant?.country,
    order,
    payerNameParam: searchParams.get('payerName'),
    type: _type,
  });
  const { isPayForMeUnpaid, payerName } = payerHandoff;
  // The retry-provisioned DVA can land after the first lookup (pre-response
  // Paystack timeout → after() retry): refetch on a bounded lane while the
  // handoff is unpaid and account-less so the bank details appear without
  // a manual refresh.
  usePayformeHandoffRefresh({
    lookupEmail,
    merchantSlug: merchant?.slug,
    onOrder: setOrder,
    orderId,
    orderToken,
    shouldRefresh:
      isPayForMeUnpaid && !payerHandoff.payerTransferAccount && !loading,
  });
  // invoice_generated is captured only after the server confirms terminal
  // artifact delivery (never optimistically at creation): the hook
  // captures an already-delivered lookup immediately and otherwise
  // refreshes on a bounded lane until the flag lands.
  useInvoiceGeneratedCapture({
    isProforma: isInvoice,
    lookupEmail,
    merchantSlug: merchant?.slug,
    onOrder: setOrder,
    order,
    orderId,
    orderToken,
  });
  const { description, heading } = buildOrderSuccessCopy({
    hasExpiredLinkState,
    hasRecoveryState,
    hasValidatedOrder,
    isDelivered: order?.notification_delivered ?? false,
    isInvoice,
    isPayForMeUnpaid,
    payerName,
  });
  const googleCustomerReviewProducts = buildGoogleReviewProducts(order);

  return (
    <div
      data-ogabassey-post-purchase={
        merchant?.slug === 'ogabassey' ? 'order' : undefined
      }
      className="min-h-screen bg-store-secondary pb-20 pt-10"
    >
      {/* Google Customer Reviews Opt-in */}
      {merchant && order?.customer_email && (
        <GoogleCustomerReviews
          merchant={merchant}
          orderId={order.id}
          email={order.customer_email}
          deliveryDate={estimatedDeliveryDate}
          country={merchant.country || 'NG'}
          products={googleCustomerReviewProducts}
        />
      )}

      <div className="oga-post-order-wrap max-w-xl mx-auto px-4">
        <div className="oga-post-panel bg-store-background rounded-3xl shadow-xl border border-store-border p-8 text-center">
          <OrderSuccessStatusIcon
            hasExpiredLinkState={hasExpiredLinkState}
            hasValidatedOrder={hasValidatedOrder}
            hasRecoveryState={hasRecoveryState}
          />

          <h1 className="text-3xl font-bold text-store-background-text mb-2">
            {heading}
          </h1>
          <p className="oga-post-muted text-store-background-text/60 mb-8">
            {description}
          </p>

          {/* Payer handoff (Pay for Me only): copyable payment
              instructions the requester forwards — amount plus transfer
              details, with no bearer token, no link, and no PII. */}
          {order && (
            <OrderSuccessPayerHandoff
              handoff={payerHandoff}
              order={order}
              payerDetailsCopied={payerDetailsCopied}
              onCopied={setPayerDetailsCopied}
            />
          )}
          {isLoading && (
            <div className="inline-flex items-center gap-2 rounded-full bg-store-secondary px-4 py-2 text-sm text-store-secondary-text/60 mb-8">
              <Loader2 className="size-4 animate-spin" />
              <span>Fetching your order summary…</span>
            </div>
          )}

          {order && (
            <OrderSuccessOrderSummary
              formatCurrency={formatCurrency}
              order={order}
            />
          )}
          <OrderSuccessRemainingCartSlot
            getHref={getHref}
            show={hasValidatedOrder && !isCancelled}
          />

          <div className="oga-post-order-actions flex flex-col gap-3">
            <OrderSuccessRecoveryAction
              getHref={getHref}
              hasExpiredLinkState={hasExpiredLinkState}
              hasRecoveryState={hasRecoveryState}
              isAuthenticated={customerSession.isAuthenticated}
            />

            {/* Cancelled or unvalidated orders show no invoice actions. */}
            {hasValidatedOrder &&
              isInvoiceMethod &&
              !isCancelled &&
              customerSession.status !== 'loading' && (
                <OrderSuccessInvoiceCta
                  archiveHref={asRoute(getHref('/receipts'))}
                  isAuthed={customerSession.isAuthenticated}
                  isDelivered={order?.notification_delivered ?? false}
                  isInvoice={isInvoice}
                  merchantSlug={merchant?.slug}
                  order={order}
                />
              )}

            <OrderSuccessNavigationLink
              href={getHref('/')}
              primary={!isLoading && !hasRecoveryState && !isInvoice}
            >
              Continue Shopping
            </OrderSuccessNavigationLink>

            {/* Unpaid proformas show the order number and PDF for payment.
                Tracking becomes a confirmation action after payment. */}
            {hasValidatedOrder && customerSession.isAuthenticated ? (
              <Link
                href={asRoute(getHref('/account/orders'))}
                className="inline-flex items-center justify-center gap-2 px-6 py-4 bg-store-background text-store-background-text font-bold rounded-xl border border-store-border hover:bg-store-secondary hover:text-store-secondary-text transition-colors w-full"
              >
                View My Orders
              </Link>
            ) : hasValidatedOrder && !isInvoice && order?.tracking_token ? (
              <OrderSuccessTrackLink
                slug={merchant?.slug}
                href={getHref(
                  `/track-order?token=${encodeURIComponent(order.tracking_token)}`
                )}
                className="inline-flex items-center justify-center gap-2 px-6 py-4 bg-store-background text-store-background-text font-bold rounded-xl border border-store-border hover:bg-store-secondary hover:text-store-secondary-text transition-colors w-full"
              >
                Track My Order
              </OrderSuccessTrackLink>
            ) : null}

            <OrderSuccessGoogleReviewLink show={hasValidatedOrder} />
          </div>
        </div>
      </div>
    </div>
  );
}
