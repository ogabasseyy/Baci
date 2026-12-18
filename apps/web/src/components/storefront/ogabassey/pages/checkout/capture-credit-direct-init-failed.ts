import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import { isNativeBnplWebView } from './is-native-bnpl-web-view';

export type CreditDirectInitFailureSource =
  | 'bnpl_launcher'
  | 'checkout_redirect'
  | 'place_order_checkout';

const CREDIT_DIRECT_INIT_FAILURE_DETAILS = {
  script_load_failed: 'Failed to load Credit Direct checkout script',
  script_load_timeout: 'Timed out loading Credit Direct checkout script',
  sdk_missing_after_load: 'Credit Direct Connect SDK missing after script load',
  sign_request_failed: 'Failed to initialize Credit Direct signature',
  popup_setup_failed: 'Failed to prepare Credit Direct checkout popup',
  init_failed: 'Credit Direct checkout initialization failed',
} as const;

export type CreditDirectInitFailureReasonCode =
  keyof typeof CREDIT_DIRECT_INIT_FAILURE_DETAILS;

interface CreditDirectInitFailedInput {
  amount?: number;
  attemptCount?: number;
  currency?: string;
  elapsedMs?: number;
  isOnline?: boolean;
  merchantSlug?: string;
  orderId: string;
  orderNumber?: string;
  preloadFailed?: boolean;
  reason: string;
  source: CreditDirectInitFailureSource;
}

const MAX_BOUNDED_ATTEMPT_COUNT = 20;
const MAX_BOUNDED_ELAPSED_MS = 300_000;

function normalizeBoundedInt(value: unknown, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.min(Math.trunc(value), max);
}

export function classifyCreditDirectInitFailureReason(
  reason: string
): CreditDirectInitFailureReasonCode {
  const normalized = reason.trim().toLowerCase();
  if (normalized.includes('timed out loading credit direct script')) {
    return 'script_load_timeout';
  }
  if (normalized.includes('failed to load credit direct script')) {
    return 'script_load_failed';
  }
  if (normalized.includes('sdk failed to load')) {
    return 'sdk_missing_after_load';
  }
  if (
    normalized.includes('initialize credit direct') ||
    normalized.includes('sign')
  ) {
    return 'sign_request_failed';
  }
  if (
    normalized.includes('preparation failed') ||
    normalized.includes('popup')
  ) {
    return 'popup_setup_failed';
  }
  return 'init_failed';
}

/**
 * Emits allowlisted non-funnel diagnostics when Credit Direct fails before onPopup fires.
 * Keeps checkout_funnel payment_started / payment_failed strictly paired while
 * making pre-popup failures visible without forwarding arbitrary SDK exception text.
 */
export function captureCreditDirectInitFailed({
  amount,
  attemptCount,
  currency,
  elapsedMs,
  isOnline,
  merchantSlug,
  orderId,
  orderNumber,
  preloadFailed,
  reason,
  source,
}: CreditDirectInitFailedInput): void {
  try {
    const safeReason = typeof reason === 'string' ? reason : '';
    const reasonCode = classifyCreditDirectInitFailureReason(safeReason);
    const trimmedSlug = merchantSlug?.trim();
    const trimmedCurrency = currency?.trim();
    const trimmedOrderNumber = orderNumber?.trim();
    const boundedAttemptCount = normalizeBoundedInt(
      attemptCount,
      MAX_BOUNDED_ATTEMPT_COUNT
    );
    const boundedElapsedMs = normalizeBoundedInt(
      elapsedMs,
      MAX_BOUNDED_ELAPSED_MS
    );
    captureClientEvent('credit_direct_checkout_init_failed', {
      ...(typeof amount === 'number' && Number.isFinite(amount)
        ? { amount }
        : {}),
      ...(boundedAttemptCount !== undefined
        ? { attempt_count: boundedAttemptCount }
        : {}),
      ...(trimmedCurrency ? { currency: trimmedCurrency } : {}),
      ...(boundedElapsedMs !== undefined
        ? { elapsed_ms: boundedElapsedMs }
        : {}),
      is_native_webview: isNativeBnplWebView(),
      ...(typeof isOnline === 'boolean' ? { is_online: isOnline } : {}),
      ...(trimmedSlug ? { merchant_slug: trimmedSlug } : {}),
      order_id: orderId,
      ...(trimmedOrderNumber ? { order_number: trimmedOrderNumber } : {}),
      payment_method: 'credit_direct',
      ...(typeof preloadFailed === 'boolean'
        ? { preload_failed: preloadFailed }
        : {}),
      reason_code: reasonCode,
      error_message: CREDIT_DIRECT_INIT_FAILURE_DETAILS[reasonCode],
      source,
    });
  } catch {
    // Telemetry is best-effort — never block error recovery UI or retry unlock.
  }
}
