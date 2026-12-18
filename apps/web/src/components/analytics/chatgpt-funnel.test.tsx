// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { analytics } from '@/lib/analytics';
import type { Product } from '@/lib/products';
import { ChatgptPixel } from './chatgpt-pixel';

vi.mock('next/navigation', () => ({ usePathname: () => '/phone' }));
vi.mock('next/script', () => ({ default: () => null }));
const product = { id: 'phone', name: 'Phone', price: 125.25 };
function consent(analytics: boolean) {
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics,
      marketing: false,
      functional: false,
    })
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it('sends scoped shopping actions with per-unit and total minor units, excluding cart page views', () => {
  consent(true);
  const send = vi.fn();
  vi.stubGlobal('oaiq', send);
  render(<ChatgptPixel pixelId="one" />);
  send.mockClear();
  analytics.viewCart([{ product: product as Product, quantity: 1 }], 'NGN');
  analytics.viewItem(product, 'NGN', 'view');
  analytics.addToCart(product, 2, 'NGN', undefined, 'add');
  analytics.beginCheckout([{ product, quantity: 2 }], 'NGN', 'checkout');
  expect(send.mock.calls).toEqual(
    [
      ['contents_viewed', 'view', 1],
      ['items_added', 'add', 2],
      ['checkout_started', 'checkout', 2],
    ].map(([type, event_id, quantity]) => [
      'measureSingle',
      'one',
      type,
      {
        type: 'contents',
        amount: 12525 * Number(quantity),
        currency: 'NGN',
        contents: [{ id: 'phone', amount: 12525, currency: 'NGN', quantity }],
      },
      { event_id },
    ])
  );
});
it('stops immediately on withdrawal and never sends through stale pixels or invalid item data', () => {
  consent(true);
  const send = vi.fn();
  vi.stubGlobal('oaiq', send);
  const view = render(<ChatgptPixel pixelId="one" />);
  view.rerender(<ChatgptPixel pixelId="two" />);
  send.mockClear();
  analytics.viewItem(product, 'JPY', 'a');
  expect(send).toHaveBeenCalledWith(
    'measureSingle',
    'two',
    'contents_viewed',
    expect.objectContaining({ amount: 125 }),
    { event_id: 'a' }
  );
  send.mockClear();
  analytics.addToCart(product, 0, 'NGN');
  analytics.viewItem(product, 'bad');
  consent(false);
  analytics.viewItem(product, 'NGN');
  view.unmount();
  consent(true);
  analytics.viewItem(product, 'NGN');
  expect(send).not.toHaveBeenCalled();
});
