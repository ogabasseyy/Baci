import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import { isNativeBnplWebView } from './is-native-bnpl-web-view';

export type CreditDirectInitFailureSource =
  | 'bnpl_launcher'
  | 'checkout_redirect'
  | 'place_order_checkout';

interface CreditDirectInitFailedInput {
  amount?: number;
  currency?: string;
  merchantSlug?: string;
  orderId: string;
  orderNumber?: string;
  reason: string;
  source: CreditDirectInitFailureSource;
}

const MAX_INIT_ERROR_LENGTH = 160;

export function classifyCreditDirectInitFailureReason(reason: string): string {
  const normalized = reason.trim().toLowerCase();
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

function sanitizeInitFailureMessage(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return 'Checkout failed';
  return trimmed
    .replaceAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .slice(0, MAX_INIT_ERROR_LENGTH);
}

/**
 * Emits non-funnel diagnostics when Credit Direct fails before onPopup fires.
 * Keeps checkout_funnel payment_started / payment_failed strictly paired while
 * making pre-popup failures (such as script load drops) visible on web and in
 * the native BNPL WebView shell.
 */
export function captureCreditDirectInitFailed({
  amount,
  currency,
  merchantSlug,
  orderId,
  orderNumber,
  reason,
  source,
}: CreditDirectInitFailedInput): void {
  try {
    const safeReason = typeof reason === 'string' ? reason : '';
    const trimmedSlug = merchantSlug?.trim();
    const trimmedCurrency = currency?.trim();
    const trimmedOrderNumber = orderNumber?.trim();
    captureClientEvent('credit_direct_checkout_init_failed', {
      ...(typeof amount === 'number' && Number.isFinite(amount)
        ? { amount }
        : {}),
      ...(trimmedCurrency ? { currency: trimmedCurrency } : {}),
      is_native_webview: isNativeBnplWebView(),
      ...(trimmedSlug ? { merchant_slug: trimmedSlug } : {}),
      order_id: orderId,
      ...(trimmedOrderNumber ? { order_number: trimmedOrderNumber } : {}),
      payment_method: 'credit_direct',
      reason_code: classifyCreditDirectInitFailureReason(safeReason),
      error_message: sanitizeInitFailureMessage(safeReason),
      source,
    });
  } catch {
    // Telemetry is best-effort — never block error recovery UI or retry unlock.
  }
}
