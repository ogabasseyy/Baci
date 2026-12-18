'use client';

import { useEffect } from 'react';
import { loadCreditDirectScript } from '@/lib/credit-direct-script-loader';
import { readCreditDirectPopupMarker } from '../credit-direct-popup-return';

interface UseCreditDirectScriptPreloadOptions {
  enabled: boolean;
  orderId: string | null;
}

/**
 * Starts downloading the Credit Direct SDK script as soon as the BNPL launcher
 * is ready to launch Credit Direct, overlapping DNS/TLS/script download with
 * order lookup and transaction signing instead of waiting in a serial waterfall.
 * Skips preloading when a popup return marker already exists for the order.
 */
export function useCreditDirectScriptPreload({
  enabled,
  orderId,
}: UseCreditDirectScriptPreloadOptions): void {
  useEffect(() => {
    if (!enabled || !orderId || readCreditDirectPopupMarker(orderId)) {
      return;
    }

    void loadCreditDirectScript({ preload: true }).catch(() => {
      // Preload is best-effort; openCreditDirectCheckout handles retry and error reporting.
    });
  }, [enabled, orderId]);
}
