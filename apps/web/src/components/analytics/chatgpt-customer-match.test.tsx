// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { publishCustomerIdentity } from '@/contexts/customer-live-identity';
import { activateChatgptFunnel } from '@/lib/chatgpt-ads/funnel';
import { ChatgptCustomerMatch } from './chatgpt-customer-match';

const session = vi.hoisted(() => ({
  user: { id: 'u', email: ' Person@Example.com ' },
  customer: { id: 'buyer' },
  isAuthenticated: true,
  isLoading: false,
}));
vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => session,
}));
const send = vi.fn();
function consent(marketing: boolean) {
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: true,
      functional: false,
      marketing,
    })
  );
  window.dispatchEvent(new Event('cookie-consent-updated'));
}
function start() {
  vi.stubGlobal('oaiq', send);
  publishCustomerIdentity(session.user, session.customer, 'shop');
  return render(<ChatgptCustomerMatch merchantId="m" merchantSlug="shop" />);
}
afterEach(() => {
  vi.unstubAllGlobals();
  send.mockClear();
  localStorage.clear();
  publishCustomerIdentity(null, null, null);
});
it('matches only the active merchant after both choices, then clears on withdrawal', async () => {
  const root = start();
  const other = activateChatgptFunnel('other', 'another');
  act(() => consent(true));
  other();
  act(() => consent(false));
  const dispose = activateChatgptFunnel('p', 'm');
  expect(send).not.toHaveBeenCalled();
  act(() => consent(true));
  const hash = (v: string) => createHash('sha256').update(v).digest('hex');
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('init', {
      pixelId: 'p',
      user: {
        email_sha256: hash('person@example.com'),
        external_id_sha256: hash('buyer'),
      },
    })
  );
  act(() => consent(false));
  expect(send).toHaveBeenLastCalledWith('init', { pixelId: 'p', user: {} });
  root.unmount();
  dispose();
});
it('clears on sign-out and never applies stale identities to another owner', async () => {
  consent(true);
  const dispose = activateChatgptFunnel('p', 'm');
  const root = start();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  act(() => publishCustomerIdentity(null, null, 'shop'));
  expect(send).toHaveBeenLastCalledWith('init', { pixelId: 'p', user: {} });
  dispose();
  const next = activateChatgptFunnel('other', 'another');
  root.unmount();
  next();
  expect(send).toHaveBeenCalledTimes(2);
});
