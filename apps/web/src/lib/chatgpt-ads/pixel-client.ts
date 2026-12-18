'use client';

// Owns the browser-only Pixel queue; keep window-backed tracking behind this client boundary.
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { toChatgptMinorUnits } from './minor-units';

type PixelQueue = ((...args: unknown[]) => void) & { q?: unknown[][] };
type PixelWindow = Window & { oaiq?: PixelQueue };
function queue(): PixelQueue | undefined {
  if (typeof window === 'undefined') return undefined;
  const target = window as PixelWindow;
  if (!target.oaiq) {
    const pending: unknown[][] = [];
    target.oaiq = Object.assign(
      (...args: unknown[]) => {
        pending.push(args);
      },
      { q: pending }
    );
  }
  return target.oaiq;
}
export function setChatgptMeasurementConsent(allowed: boolean): void {
  queue()?.('consent', allowed);
}
const CHATGPT_PIXEL_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidChatgptPixelId(pixelId: string): boolean {
  return CHATGPT_PIXEL_ID_PATTERN.test(pixelId);
}

export function initializeChatgptPixel(
  pixelId: string,
  allowed: boolean
): void {
  if (!isValidChatgptPixelId(pixelId)) return;
  const pixel = queue();
  pixel?.('consent', allowed);
  pixel?.('init', { pixelId });
}
export function measureChatgptPage(pixelId: string): void {
  if (!isValidChatgptPixelId(pixelId) || !isAnalyticsAllowed()) return;
  queue()?.('measureSingle', pixelId, 'page_viewed', { type: 'contents' });
}

const shoppingEvents = {
  view_item: 'contents_viewed',
  add_to_cart: 'items_added',
  begin_checkout: 'checkout_started',
} as const;

// Purchases remain exclusively on the confirmed, consented server path.
export function measureChatgptFunnel(
  event: keyof typeof shoppingEvents,
  items: ReadonlyArray<{ id: string; price: number; quantity: number }>,
  currencyCode: string,
  eventId: string
): void {
  const pixel = socialPixelContext.get('chatgpt');
  if (!pixel || !isAnalyticsAllowed() || !items.length || !eventId.trim())
    return;
  try {
    const currency = currencyCode.toUpperCase();
    const contents = items.map(({ id, price, quantity }) => {
      if (!id.trim() || !Number.isSafeInteger(quantity) || quantity < 1)
        throw new Error('invalid_chatgpt_item');
      return {
        id,
        amount: toChatgptMinorUnits(price, currency),
        currency,
        quantity,
      };
    });
    const amount = contents.reduce(
      (sum, item) => sum + item.amount * item.quantity,
      0
    );
    if (!Number.isSafeInteger(amount)) return;
    queue()?.(
      'measureSingle',
      pixel.id,
      shoppingEvents[event],
      { type: 'contents', amount, currency, contents },
      { event_id: eventId }
    );
  } catch {
    // A malformed line or unavailable SDK must never interrupt checkout.
  }
}
