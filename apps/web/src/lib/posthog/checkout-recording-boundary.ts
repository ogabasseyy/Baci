import { isCheckoutPathname } from '@/lib/posthog/checkout-path';

export interface CheckoutRecorder {
  isRecordingConfigured: () => boolean;
  stop: () => void;
}

let connectedRecorder: CheckoutRecorder | undefined;

/** Called by the lazily loaded browser client once it can stop a recording. */
export function connectCheckoutRecorder(recorder: CheckoutRecorder): void {
  connectedRecorder = recorder;
}

/**
 * Stops recording when the next route is not checkout. Call it from the route's
 * layout phase: rrweb receives DOM mutations in a later microtask, so stopping
 * there keeps the next page out of the recording. A passive effect is too late.
 * Kept free of posthog-js so the route boundary does not pull in the client.
 */
export function stopCheckoutRecordingBeforeLeaving(pathname: string): void {
  if (
    !connectedRecorder?.isRecordingConfigured() ||
    isCheckoutPathname(pathname)
  ) {
    return;
  }

  connectedRecorder.stop();
}
