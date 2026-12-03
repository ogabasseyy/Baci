'use client';

import { History, Loader2, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type {
  StorefrontTransformedOrder,
  StorefrontTransformedOrderItem,
} from '@baci/shared';
import {
  ReviewRatingDialog,
  type ReviewRatingProduct,
} from './review-rating-dialog';

interface Review {
  id: string;
  product_id: string;
  rating: number;
  status: string;
  created_at: string;
  body?: string | null;
  products?: { name?: string; images?: string[] } | null;
}

// Module-scope helper: keeps try/catch out of the component body so React
// Compiler can optimize the component.
async function fetchReviewPageData(
  merchantSlug: string,
  merchantId: string,
  customerEmail: string
): Promise<{
  orders: StorefrontTransformedOrder[] | null;
  reviews: Review[] | null;
}> {
  try {
    // 1. Fetch Orders to find pending reviews
    const ordersRes = await fetch(
      `/api/storefront/orders?merchantSlug=${merchantSlug}`
    );
    const ordersData = (await ordersRes.json()) as {
      orders?: StorefrontTransformedOrder[];
    };

    // 2. Fetch User's History of Reviews
    const reviewsRes = await fetch(
      `/api/reviews?merchantId=${merchantId}&customerEmail=${encodeURIComponent(customerEmail)}`
    );
    const reviewsData = (await reviewsRes.json()) as { reviews?: Review[] };

    return {
      orders: ordersData.orders ?? null,
      reviews: reviewsData.reviews ?? null,
    };
  } catch (err) {
    console.error('Failed to fetch review data', err);
    return { orders: null, reviews: null };
  }
}

function ReviewEmptyState({ history = false }: { history?: boolean }) {
  const Icon = history ? History : Star;
  return (
    <div className="grid min-h-56 justify-items-center content-center rounded-2xl border border-dashed border-store-border bg-(--ogabassey-surface-muted) p-6 text-center">
      <Icon aria-hidden="true" className="mb-3 size-6 text-store-primary" />
      <h2 className="font-semibold">
        {history ? 'No Review History' : 'No Pending Reviews'}
      </h2>
      <p className="mt-2 text-sm text-store-background-text/75">
        {history
          ? 'Your past reviews will appear here.'
          : 'Delivered purchases that you can review will appear here.'}
      </p>
    </div>
  );
}

export function OgabasseyV2Reviews() {
  const rateTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending');
  const historyButtonRef = useRef<HTMLButtonElement | null>(null);
  const [selectedProduct, setSelectedProduct] =
    useState<ReviewRatingProduct | null>(null);

  const { customer, isAuthenticated } = useCustomerAuth();
  const { merchant } = useMerchantSafe() || {};

  const [orders, setOrders] = useState<StorefrontTransformedOrder[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);

  // Loading is derived instead of mirrored into state by the effect: we are
  // loading whenever the current auth/merchant/customer combination has not
  // settled its fetch yet.
  const fetchKey =
    isAuthenticated && merchant?.slug && merchant?.id && customer?.email
      ? `${merchant.slug}|${merchant.id}|${customer.email}`
      : null;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [prevFetchKey, setPrevFetchKey] = useState(fetchKey);

  // Reset inline when the fetch inputs change (prev-prop comparison during
  // render, before return) so a session change re-shows the loader without a
  // stale-data frame.
  if (fetchKey !== prevFetchKey) {
    setPrevFetchKey(fetchKey);
    setSettledKey(null);
  }

  const isLoading = fetchKey !== null && settledKey !== fetchKey;

  // Fetch data
  useEffect(() => {
    if (
      !isAuthenticated ||
      !merchant?.slug ||
      !merchant?.id ||
      !customer?.email
    ) {
      return;
    }

    const key = `${merchant.slug}|${merchant.id}|${customer.email}`;
    let cancelled = false;
    fetchReviewPageData(merchant.slug, merchant.id, customer.email).then(
      (data) => {
        if (cancelled) return;
        if (data.orders) setOrders(data.orders);
        if (data.reviews) setReviews(data.reviews);
        setSettledKey(key);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, merchant?.slug, merchant?.id, customer?.email]);

  // Derive "Pending" items from Delivered orders
  // Flatten orders into items, filter only delivered, exclude items already reviewed
  const pendingItems = orders
    .filter(
      (o) => o.shipping_status === 'delivered' || o.status === 'Delivered'
    ) // Support both status fields
    .flatMap((order) =>
      (order.items ?? []).map((item) => ({
        ...item,
        orderDate: order.created_at,
        orderId: order.id,
        // Ensure image structure matches Product interface
        image: item.image || item.product_image || '/placeholder.png',
      }))
    )
    .filter((item) => item.product_id)
    .filter((item) => {
      // Check if this product has already been reviewed by the user
      // Note: This check is simple; robust systems might allow re-reviewing different instances
      return !reviews.some((r) => r.product_id === item.product_id);
    });

  const handleOpenRate = (item: StorefrontTransformedOrderItem) => {
    setSelectedProduct({
      id: item.product_id,
      name: item.name,
      image: item.image || item.image_url || '/placeholder.png',
    });
  };

  const handleRateSubmit = async (rating: number) => {
    if (!selectedProduct || !merchant || !customer) return false;

    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          merchantId: merchant.id,
          customerEmail: customer.email,
          customerName:
            `${customer.first_name || ''} ${customer.last_name || ''}`.trim() ||
            'Anonymous',
          rating,
          body: 'Rated via Quick Rate', // Simple default or expand modal to capture text
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { review: Review };
        // Optimistically update UI
        const newReview = {
          ...data.review,
          products: {
            name: selectedProduct.name,
            images: [selectedProduct.image],
          },
        };

        setReviews((prev) => [newReview, ...prev]);
        setActiveTab('history');
        return true;
      }
    } catch (err) {
      console.error('Failed to submit review', err);
    }
    return false;
  };

  if (isLoading) {
    return (
      <div className="min-h-72 bg-store-background flex items-center justify-center">
        <p
          className="flex items-center gap-3 text-store-background-text"
          role="status"
        >
          <Loader2
            className="motion-safe:animate-spin"
            size={24}
            aria-hidden="true"
          />{' '}
          Loading your reviews…
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-[65vh] bg-store-background text-store-background-text pb-24 pt-8 md:pb-16 md:pt-14">
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
            My Reviews
          </h1>
          <p className="mt-3 text-store-background-text/75">
            Rate products from delivered orders and see your past reviews.
          </p>
        </header>
        <div
          role="group"
          aria-label="Review filters"
          className="mb-6 inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-store-border bg-(--ogabassey-surface-muted) p-1"
        >
          <button
            type="button"
            onClick={() => setActiveTab('pending')}
            aria-pressed={activeTab === 'pending'}
            className="min-h-11 rounded-lg px-4 text-sm font-semibold text-store-background-text/75 hover:bg-store-background aria-pressed:bg-store-background aria-pressed:text-store-primary aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-store-primary"
          >
            To Review ({pendingItems.length})
          </button>
          <button
            type="button"
            ref={historyButtonRef}
            onClick={() => setActiveTab('history')}
            aria-pressed={activeTab === 'history'}
            className="min-h-11 rounded-lg px-4 text-sm font-semibold text-store-background-text/75 hover:bg-store-background aria-pressed:bg-store-background aria-pressed:text-store-primary aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-store-primary"
          >
            History ({reviews.length})
          </button>
        </div>

        {activeTab === 'pending' ? (
          <div className="space-y-4">
            {pendingItems.length > 0 ? (
              pendingItems.map((item) => (
                <div
                  key={`${item.orderId}-${item.id}`}
                  className="flex flex-wrap items-center gap-4 rounded-2xl border border-store-border bg-(--ogabassey-surface) p-4 sm:flex-nowrap"
                >
                  <div className="ogabassey-product-card-image-surface size-16 bg-gray-50 rounded-lg p-2 shrink-0 border border-gray-100 relative">
                    <CdnFormatImage
                      src={item.image}
                      alt={item.name}
                      fill
                      sizes="64px"
                      className="object-contain mix-blend-multiply p-1"
                    />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-bold text-store-background-text text-sm mb-1">
                      {item.name}
                    </h3>
                    <p className="text-xs text-store-background-text/75">
                      Purchased on{' '}
                      {new Date(item.orderDate).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(event) => {
                      rateTriggerRef.current = event.currentTarget;
                      handleOpenRate(item);
                    }}
                    className="min-h-11 shrink-0 rounded-lg bg-store-primary px-4 text-sm font-bold text-store-primary-text hover:bg-store-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary"
                  >
                    Rate Now
                  </button>
                </div>
              ))
            ) : (
              <ReviewEmptyState />
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {reviews.length > 0 ? (
              reviews.map((review) => (
                <div
                  key={review.id}
                  className="rounded-2xl border border-store-border bg-(--ogabassey-surface) p-4 sm:p-6"
                >
                  <div className="flex items-start gap-4">
                    <div className="ogabassey-product-card-image-surface size-12 bg-gray-50 rounded-lg p-1 shrink-0 border border-gray-100 relative">
                      <CdnFormatImage
                        // Handle joined product data structure
                        src={review.products?.images?.[0] || '/placeholder.png'}
                        alt={review.products?.name || 'Product'}
                        fill
                        sizes="48px"
                        className="object-contain mix-blend-multiply p-1"
                      />
                    </div>
                    <div className="flex-1">
                      <div className="flex flex-wrap justify-between gap-x-3">
                        <h3 className="font-bold text-store-background-text text-sm">
                          {review.products?.name || 'Product Name'}
                        </h3>
                        <span className="text-xs text-store-background-text/75">
                          {new Date(review.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <div
                        className="flex items-center gap-1 my-1"
                        role="img"
                        aria-label={`${review.rating} out of 5 stars`}
                      >
                        {[0, 1, 2, 3, 4].map((i) => (
                          <Star
                            key={i}
                            aria-hidden="true"
                            size={14}
                            fill={i < review.rating ? '#FACC15' : 'none'}
                            className={
                              i < review.rating
                                ? 'text-yellow-400'
                                : 'text-gray-300'
                            }
                          />
                        ))}
                      </div>
                      {review.body && (
                        <p className="text-sm text-store-background-text/75 mt-2">
                          &quot;{review.body}&quot;
                        </p>
                      )}

                      {/* Status Badge */}
                      <div className="mt-2">
                        <span
                          className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full ${
                            review.status === 'approved'
                              ? 'bg-green-100 text-green-700'
                              : review.status === 'rejected'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-yellow-100 text-yellow-700'
                          }`}
                        >
                          {review.status}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <ReviewEmptyState history />
            )}
          </div>
        )}
      </div>

      {selectedProduct && (
        <ReviewRatingDialog
          onClose={() => setSelectedProduct(null)}
          onRestoreFocus={() => {
            const trigger = rateTriggerRef.current;
            if (trigger?.isConnected) {
              trigger.focus();
            } else {
              historyButtonRef.current?.focus();
            }
          }}
          product={selectedProduct}
          onSubmit={handleRateSubmit}
        />
      )}
    </div>
  );
}
