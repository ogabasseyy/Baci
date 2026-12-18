'use client';

import { useLayoutEffect } from 'react';
import { declareRecordableCheckout } from '@/lib/posthog/checkout-recording-boundary';

/**
 * Marks the mounted checkout as one the recorder may capture. Render it only
 * after the server has decided that, see `shouldRecordCheckout`. The layout
 * phase lets leaving stop the recorder before it receives the next page.
 */
export function RecordableCheckout() {
  useLayoutEffect(() => declareRecordableCheckout(), []);

  return null;
}
