'use client';

import { Clock, Search } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ThemedButton, ThemedCard, ThemedInput } from '@/components/themed';
import { CardContent } from '@/components/ui/card';
import { useMerchant } from '@/hooks/merchant';
import { usePrivateSearchParamsState } from '@/hooks/use-private-search-params';
import { cn } from '@/lib/utils';
import {
  fetchOrderTracking,
  type TrackingLookupParams,
} from './fetch-order-tracking';
import { resolveTrackOrderMerchantSlug } from './resolve-track-order-merchant-slug';
import { TrackOrderOverview } from './track-order-overview';
import { TrackOrderPurchaseDetails } from './track-order-purchase-details';
import type { OrderData } from './track-order-types';

export default function OrderTrackPage() {
  return <OrderTrackContent />;
}

function OrderTrackContent() {
  const [orderNumber, setOrderNumber] = useState('');
  const [email, setEmail] = useState('');
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderData, setOrderData] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { searchParams, isReady } = usePrivateSearchParamsState();
  const params = useParams();
  const { merchant } = useMerchant();
  const merchantSlug = resolveTrackOrderMerchantSlug(
    merchant?.slug,
    params?.slug
  );

  const qToken = searchParams.get('token');
  const qOrderId = searchParams.get('order_id') || searchParams.get('orderId');
  const qOrderNumber =
    searchParams.get('order_number') || searchParams.get('orderNumber');
  const qEmail = searchParams.get('email');

  // Token-based lookup (from order-success link) hides the manual form.
  // Derived from the URL instead of effect-synced state.
  const isTokenLookup = !!qToken;

  // Will the effect below auto-trigger a lookup for the current URL params?
  const willAutoFetch = !!qToken || !!((qOrderId || qOrderNumber) && qEmail);

  // Seed/reset the form fields from URL params during render with a
  // prev-compare instead of an effect (react.dev: adjusting some state when a
  // prop changes), avoiding a stale frame between commits.
  const [prevSearchKey, setPrevSearchKey] = useState<string | null>(null);
  const searchKey = searchParams.toString();
  if (isReady && searchKey !== prevSearchKey) {
    setPrevSearchKey(searchKey);

    // Clear stale state when params are absent
    if (!qEmail) setEmail('');
    if (!qOrderId) setOrderId(null);
    if (!qOrderNumber) setOrderNumber('');

    if (!qToken) {
      if (qOrderId) setOrderId(qOrderId);
      if (qEmail) setEmail(qEmail);
      if (!qOrderId && qOrderNumber && qEmail) setOrderNumber(qOrderNumber);
    }

    // Enter the loading state for URL-triggered lookups here (render-time
    // prev-compare) so the effect never sets state synchronously.
    if (willAutoFetch) {
      setLoading(true);
      setError(null);
    }
  }

  // Manual form submissions — sets the loading state in the event handler.
  const handleFetchTracking = async (trackingParams: TrackingLookupParams) => {
    setLoading(true);
    setError(null);

    const result = await fetchOrderTracking(merchantSlug, trackingParams);

    setOrderData(result.data);
    setError(result.error);
    setLoading(false);
  };

  // Automatic tracking from URL params. The loading state is entered by the
  // render-time prev-compare above; results land via the async callback.
  useEffect(() => {
    if (!isReady) return;
    const token = searchParams.get('token');
    const orderIdParam =
      searchParams.get('order_id') || searchParams.get('orderId');
    const orderNumberParam =
      searchParams.get('order_number') || searchParams.get('orderNumber');
    const emailParam = searchParams.get('email');

    let trackingParams: TrackingLookupParams | null = null;
    if (token) {
      // Token-based lookup (from order-success link) — no email needed
      trackingParams = { tracking_token: token };
    } else if ((orderIdParam || orderNumberParam) && emailParam) {
      trackingParams = orderIdParam
        ? { order_id: orderIdParam, email: emailParam }
        : { order_number: orderNumberParam, email: emailParam };
    }
    if (!trackingParams) return;

    let cancelled = false;
    fetchOrderTracking(merchantSlug, trackingParams).then((result) => {
      if (cancelled) return;
      setOrderData(result.data);
      setError(result.error);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [isReady, searchParams, merchantSlug]);

  const handleTrackOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedOrderNumber = orderNumber.trim();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Email is required to track an order.');
      return;
    }
    if (!trimmedOrderNumber && !orderId) {
      setError('Order number is required.');
      return;
    }

    await handleFetchTracking({
      order_number: trimmedOrderNumber || null,
      order_id: trimmedOrderNumber ? null : orderId,
      email: trimmedEmail,
    });
  };

  return (
    <main
      className={cn(
        'order-tracking container mx-auto px-4 py-8 max-w-4xl',
        ['ogabassey', 'ogabassey.com', 'www.ogabassey.com'].includes(
          merchantSlug?.toLowerCase() ?? ''
        ) && 'ogabassey-tracking'
      )}
    >
      <header className="tracking-intro mb-6">
        <h1 className="text-3xl font-bold mb-2">Track Your Order</h1>
        {!isTokenLookup && (
          <p className="text-muted-foreground">
            Enter your order number and email to track your delivery
          </p>
        )}
      </header>

      {!isTokenLookup && (
        <ThemedCard className="tracking-lookup mb-6">
          <CardContent className="pt-6">
            <form onSubmit={handleTrackOrder} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="orderNumber"
                    className="block text-sm font-medium mb-1"
                  >
                    Order Number
                  </label>
                  <ThemedInput
                    id="orderNumber"
                    placeholder="ORD-241204-A7K3-2"
                    value={orderNumber}
                    onChange={(e) => setOrderNumber(e.target.value)}
                  />
                </div>
                <div>
                  <label
                    htmlFor="email"
                    className="block text-sm font-medium mb-1"
                  >
                    Email Address
                  </label>
                  <ThemedInput
                    id="email"
                    type="email"
                    placeholder="your@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>
              <ThemedButton
                type="submit"
                className="tracking-submit w-full"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <Clock className="mr-2 size-4 animate-spin" />
                    Searching…
                  </>
                ) : (
                  <>
                    <Search className="mr-2 size-4" />
                    Track Order
                  </>
                )}
              </ThemedButton>
            </form>
          </CardContent>
        </ThemedCard>
      )}

      {/* Loading indicator for token-based lookups (form is hidden) */}
      {isTokenLookup && loading && (
        <div className="flex items-center justify-center py-12">
          <Clock className="mr-2 size-5 animate-spin text-muted-foreground" />
          <span className="text-muted-foreground">Searching…</span>
        </div>
      )}

      {/* Error banner — always visible regardless of lookup mode */}
      {error && (
        <div
          role="alert"
          aria-atomic="true"
          className="tracking-error mb-6 rounded-xl border p-4 text-sm"
        >
          {error}
        </div>
      )}

      {orderData && (
        <div className="space-y-6">
          <TrackOrderOverview
            orderData={orderData}
            trackingToken={qToken}
            onCancelled={() => {
              if (qToken) void handleFetchTracking({ tracking_token: qToken });
            }}
          />
          <TrackOrderPurchaseDetails orderData={orderData} />
        </div>
      )}
    </main>
  );
}
