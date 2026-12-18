'use client';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { toChatgptMinorUnits } from './minor-units';
import { measurementQueue } from './pixel-client';

let owner: { pixelId: string; merchantId?: string } | undefined;
const observers = new Set<() => void>();
export function observeChatgptOwner(onChange: (current: typeof owner) => void) {
  const update = () => onChange(owner);
  observers.add(update);
  update();
  return () => {
    observers.delete(update);
  };
}
let timer: number | undefined;
const pending: Array<{
  merchantId: string;
  url: string;
  deliver: (pixelId: string) => void;
}> = [];
function checkConsent() {
  if (!isAnalyticsAllowed()) discard();
}
function discard() {
  pending.length = 0;
  window.clearTimeout(timer);
  window.removeEventListener('cookie-consent-updated', checkConsent);
  window.removeEventListener('storage', checkConsent);
  window.removeEventListener('pagehide', discard);
}

// The streamed measurement component can hydrate after the first product view.
export function activateChatgptFunnel(pixelId: string, merchantId?: string) {
  const current = { pixelId, merchantId };
  owner = current;
  for (const update of observers) update();
  const entries = pending.splice(0);
  discard();
  for (const entry of entries) {
    if (
      entry.merchantId === merchantId &&
      entry.url === window.location.href &&
      isAnalyticsAllowed()
    ) {
      try {
        entry.deliver(pixelId);
      } catch {
        /* Isolate SDK failures during hydration. */
      }
    }
  }
  return () => {
    if (owner === current) {
      owner = undefined;
      for (const update of observers) update();
    }
  };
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
  eventId: string,
  merchantId?: string
): void {
  if (!isAnalyticsAllowed() || !items.length || !eventId.trim()) return;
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
    const deliver = (pixelId: string) =>
      measurementQueue(pixelId)?.(
        'measureSingle',
        pixelId,
        shoppingEvents[event],
        { type: 'contents', amount, currency, contents },
        { event_id: eventId }
      );
    if (owner) {
      if (!merchantId || merchantId === owner.merchantId)
        deliver(owner.pixelId);
    } else if (merchantId && pending.length < 50) {
      if (!pending.length) {
        window.addEventListener('cookie-consent-updated', checkConsent);
        window.addEventListener('storage', checkConsent);
        window.addEventListener('pagehide', discard);
        timer = window.setTimeout(discard, 30000);
      }
      pending.push({ merchantId, url: window.location.href, deliver });
    }
  } catch {
    // A malformed line or unavailable SDK must never interrupt checkout.
  }
}
