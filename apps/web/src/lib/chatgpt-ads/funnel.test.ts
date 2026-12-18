// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { activateChatgptFunnel, measureChatgptFunnel } from './funnel';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});
it.each([
  'merchant',
  'navigation',
  'revocation',
  'expiry',
] as const)('drops stale cart events after %s', (reason) => {
  vi.useFakeTimers();
  const send = vi.fn();
  vi.stubGlobal('oaiq', send);
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: true,
      marketing: false,
      functional: false,
    })
  );
  measureChatgptFunnel(
    'add_to_cart',
    [{ id: 'phone', price: 300, quantity: 1 }],
    'NGN',
    'add',
    'shop'
  );
  if (reason === 'navigation') window.history.replaceState(null, '', '/other');
  if (reason === 'revocation') localStorage.clear();
  if (reason === 'expiry') vi.advanceTimersByTime(31000);
  const dispose = activateChatgptFunnel(
    'pixel',
    reason === 'merchant' ? 'other' : 'shop'
  );
  dispose();
  expect(send).not.toHaveBeenCalled();
});
