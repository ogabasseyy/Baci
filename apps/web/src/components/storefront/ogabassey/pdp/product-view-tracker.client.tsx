'use client';

import { useEffect, useRef } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { buildProductEvent } from '@/lib/analytics/build-product-event';
import { resolveTrackingCurrency } from '@/lib/analytics/resolve-tracking-currency';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';
import { schedulePostLcpActivation } from '@/lib/dom/schedule-post-lcp-activation';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { sanitizeTrackingUrl } from '@/lib/privacy/sanitize-tracking-url';

type EventTrackingModule = typeof import('@/lib/event-tracking');

/**
 * Module-scope dynamic import keeps the tracker and ad-pixel helpers out of
 * the PDP's critical bundle; it loads after hydration, off the LCP path.
 */
function loadEventTracking(): Promise<EventTrackingModule> {
  return import('@/lib/event-tracking');
}

function getSessionId(): string {
  if (typeof window === 'undefined') return '';

  try {
    let sessionId = sessionStorage.getItem('baci_session_id');
    if (!sessionId) {
      if (
        typeof crypto === 'undefined' ||
        typeof crypto.randomUUID !== 'function'
      ) {
        return '';
      }
      sessionId = `sess_${crypto.randomUUID()}`;
      sessionStorage.setItem('baci_session_id', sessionId);
    }
    return sessionId;
  } catch {
    return '';
  }
}

function sendUnloadSafeProductView({
  category,
  currency,
  merchantId,
  name,
  pageUrl,
  price,
  productId,
}: {
  category?: string;
  currency: string;
  merchantId: string;
  name: string;
  pageUrl?: string;
  price: number;
  productId: string;
}) {
  try {
    const eventId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined;
    const productEvent = buildProductEvent({
      currency,
      eventId,
      eventType: 'product_view',
      merchantId,
      product: { id: productId, name, price, category },
    });
    const body = JSON.stringify({
      ...productEvent,
      session_id: getSessionId(),
      user_agent:
        typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      referrer:
        typeof document !== 'undefined' && document.referrer
          ? sanitizeTrackingUrl(document.referrer)
          : undefined,
      page_url: pageUrl,
      analytics_consent: isAnalyticsAllowed(),
      marketing_consent: isMarketingAllowed(),
      timestamp: new Date().toISOString(),
    });

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function'
    ) {
      try {
        const sent = navigator.sendBeacon(
          '/api/events',
          new Blob([body], { type: 'application/json' })
        );
        if (sent) return;
      } catch {
        // Fall back to keepalive fetch when sendBeacon throws.
      }
    }

    if (typeof fetch === 'function') {
      void fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {
        // Analytics must never break page unload.
      });
    }
  } catch {
    // Analytics must never break the product page.
  }
}

interface OgabasseyPdpProductViewTrackerProps {
  productId: string;
  name: string;
  price: number;
  category?: string;
  loadTracker?: () => Promise<EventTrackingModule>;
}

/**
 * Reports one product_view per product page to Baci (`/api/events`) and the
 * ad pixels. Renders nothing. Waits for prerender activation so a
 * speculatively prerendered PDP the shopper never opens is not counted.
 */
export function OgabasseyPdpProductViewTracker({
  productId,
  name,
  price,
  category,
  loadTracker = loadEventTracking,
}: OgabasseyPdpProductViewTrackerProps) {
  const merchant = useMerchantSafe()?.merchant;
  const merchantId = merchant?.id;
  const currency = resolveTrackingCurrency(merchant);
  const reportedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!merchantId || !productId) return;
    const activeMerchantId = merchantId;
    const trackingKey = `${activeMerchantId}:${productId}`;
    if (reportedKeyRef.current === trackingKey) return;
    let cancelled = false;
    let reported = false;
    let pageActivated = false;
    let activatedPageUrl: string | undefined;
    let removePageHideListener: () => void = () => undefined;
    let cancelActivation: () => void = () => undefined;

    function flushUnloadSafe() {
      if (
        reported ||
        reportedKeyRef.current === trackingKey ||
        !pageActivated
      ) {
        return;
      }
      reported = true;
      reportedKeyRef.current = trackingKey;
      removePageHideListener();
      cancelActivation();
      sendUnloadSafeProductView({
        category,
        currency,
        merchantId: activeMerchantId,
        name,
        pageUrl: activatedPageUrl,
        price,
        productId,
      });
    }

    function handlePageHide() {
      if (cancelled) return;
      flushUnloadSafe();
    }

    const cancelPrerender = runWhenPageActivated(() => {
      if (cancelled) return;
      pageActivated = true;
      activatedPageUrl =
        typeof window !== 'undefined'
          ? sanitizeTrackingUrl(window.location.href)
          : undefined;
      if (
        reported ||
        reportedKeyRef.current === trackingKey ||
        typeof window === 'undefined'
      ) {
        return;
      }
      window.addEventListener('pagehide', handlePageHide, { once: true });
      removePageHideListener = () => {
        window.removeEventListener('pagehide', handlePageHide);
      };
    });

    cancelActivation = schedulePostLcpActivation(() => {
      if (cancelled || reported || reportedKeyRef.current === trackingKey)
        return;
      void loadTracker()
        .then(({ trackEvent }) => {
          if (cancelled || reported || reportedKeyRef.current === trackingKey)
            return;
          reported = true;
          reportedKeyRef.current = trackingKey;
          removePageHideListener();
          trackEvent.productView(
            activeMerchantId,
            { id: productId, name, price, category },
            currency
          );
        })
        .catch(() => {
          // Analytics must never break the product page.
        });
    });

    return () => {
      cancelled = true;
      flushUnloadSafe();
      removePageHideListener();
      cancelPrerender();
      cancelActivation();
    };
  }, [merchantId, productId, name, price, category, currency, loadTracker]);

  return null;
}
