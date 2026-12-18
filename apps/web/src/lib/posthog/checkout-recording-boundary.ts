import { isCheckoutPathname } from '@/lib/posthog/checkout-path';

export interface CheckoutRecorder {
  isRecordingConfigured: () => boolean;
  /** Re-evaluates the current page, starting the recording if now allowed. */
  refresh: () => void;
  stop: () => void;
}

let connectedRecorder: CheckoutRecorder | undefined;
let declaredCheckouts = 0;

/** Called by the lazily loaded browser client once it can stop a recording. */
export function connectCheckoutRecorder(recorder: CheckoutRecorder): void {
  connectedRecorder = recorder;
}

/** Nothing is recorded unless a mounted checkout has declared itself. */
export function isRecordableCheckoutDeclared(): boolean {
  return declaredCheckouts > 0;
}

/**
 * Declares that the mounted checkout may be recorded and returns the function
 * that withdraws it. PostHog may boot before or after this call.
 */
export function declareRecordableCheckout(): () => void {
  declaredCheckouts += 1;
  connectedRecorder?.refresh();
  let withdrawn = false;

  return () => {
    if (withdrawn) {
      return;
    }
    withdrawn = true;
    declaredCheckouts -= 1;
    if (declaredCheckouts === 0 && connectedRecorder?.isRecordingConfigured()) {
      connectedRecorder.stop();
    }
  };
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
