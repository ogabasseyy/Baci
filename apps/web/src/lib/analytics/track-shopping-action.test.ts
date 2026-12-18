import { expect, it, vi } from 'vitest';
import { measureChatgptFunnel } from '../chatgpt-ads/funnel';
import { trackShoppingAction } from './track-shopping-action';
import { trackSocialFunnel } from './track-social-funnel';

vi.mock('../chatgpt-ads/funnel', () => ({
  measureChatgptFunnel: vi.fn(),
}));
vi.mock('./track-social-funnel', () => ({ trackSocialFunnel: vi.fn() }));

it.each([
  'view_item',
  'add_to_cart',
  'begin_checkout',
] as const)('shares one %s identity and basket across destinations', (event) => {
  vi.clearAllMocks();
  const items = [{ id: 'phone', name: 'Phone', price: 200, quantity: 2 }];
  const id = event;
  trackShoppingAction(event, items, 'NGN', id, 'shop');
  expect(measureChatgptFunnel).toHaveBeenCalledExactlyOnceWith(
    event,
    items,
    'NGN',
    id,
    'shop'
  );
  expect(trackSocialFunnel).toHaveBeenCalledExactlyOnceWith(
    event,
    items,
    'NGN',
    id
  );
});
