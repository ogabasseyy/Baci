import { storefrontRouteSegments } from '@/config/storefront-route-segments';
import {
  type PostLoadTriggerReason,
  schedulePostLoadTrigger,
} from '@/lib/dom/schedule-post-load-trigger';

export const DEFAULT_PIXEL_IDLE_DELAY_MS = 3_500;
export const DEFAULT_PIXEL_IDLE_TIMEOUT_MS = 2_000;

export type MarketingPixelLoadReason = PostLoadTriggerReason;

export interface ScheduleMarketingPixelLoadOptions {
  /**
   * Delay (ms) after `window.load` (or immediately when already `complete`)
   * before scheduling `requestIdleCallback` / firing the idle fallback.
   * @default 3500
   */
  idleDelayMs?: number;
  /**
   * Maximum wait (ms) passed to `requestIdleCallback` once `idleDelayMs`
   * elapses (values below 0 clamp to 0).
   * @default 2000
   */
  idleTimeoutMs?: number;
}

const NON_SLUG_FIRST_SEGMENTS = new Set<string>([
  ...storefrontRouteSegments.STOREFRONT_ROUTE_FIRST_SEGMENTS,
  'admin',
  'auth',
  'builder',
  'dashboard',
  'feeds',
  'login',
  'onboarding',
  'payments',
  'reset-password',
]);

/**
 * Returns true on checkout, order-success, and payment conversion routes
 * where marketing pixels must load immediately so conversion tracking is
 * never delayed.
 */
export function isConversionRoutePathname(
  pathname: string | null | undefined
): boolean {
  if (!pathname) {
    return false;
  }

  const cleanPath = pathname.split('?')[0]?.split('#')[0] ?? '';
  const segments = cleanPath
    .split('/')
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());

  if (segments.length === 0) {
    return false;
  }

  const [first, second, third] = segments;

  if (
    first === 'checkout' ||
    first === 'order-success' ||
    (first === 'account' && second === 'checkout-return') ||
    (first === 'payments' && second === 'oxygen')
  ) {
    return true;
  }

  if (NON_SLUG_FIRST_SEGMENTS.has(first)) {
    return false;
  }

  return (
    second === 'checkout' ||
    second === 'order-success' ||
    (second === 'account' && third === 'checkout-return')
  );
}

/**
 * Defers third-party marketing pixel script injection off the initial critical
 * path until the earliest of:
 * - first meaningful user interaction (`pointerdown`, `keydown`, `touchstart`,
 *   `scroll`), or
 * - a post-load idle fallback (`window.load` + `idleDelayMs` +
 *   `requestIdleCallback`).
 */
export function scheduleMarketingPixelLoad(
  onTrigger: (reason: MarketingPixelLoadReason) => void,
  {
    idleDelayMs = DEFAULT_PIXEL_IDLE_DELAY_MS,
    idleTimeoutMs = DEFAULT_PIXEL_IDLE_TIMEOUT_MS,
  }: ScheduleMarketingPixelLoadOptions = {}
): () => void {
  return schedulePostLoadTrigger(onTrigger, {
    idleDelayMs,
    idleTimeoutMs,
  });
}
