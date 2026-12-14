// @vitest-environment-options {"url":"https://shop.example.com"}
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatwootWidget, requestChatwootOpen } from './chatwoot-widget';
import {
  config,
  resetChatwootGlobals,
  SupportStatus,
} from './chatwoot-widget.test-support';
import { useDirectChatSupport } from './direct-chat-support';

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ basePath: '/ogabassey' }),
}));
const schedule = vi.hoisted(() => vi.fn(() => () => {}));
vi.mock('./schedule-chatwoot-load', () => ({ scheduleChatwootLoad: schedule }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('./chatwoot-inline-cart-bridge-loader', () => ({
  preloadChatwootInlineCartBridge: vi.fn(),
}));
afterEach(() => {
  cleanup();
  resetChatwootGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it('keeps the direct launcher and defers all Chatwoot connections until support is requested', () => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  render(
    <ChatwootWidget config={{ ...config, storeSlug: 'ogabassey' }}>
      <SupportStatus />
    </ChatwootWidget>
  );
  act(() => {
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(60000);
  });
  expect(schedule).not.toHaveBeenCalled();
  expect(screen.getByTestId('launcher-suppressed').textContent).toBe('false');
  expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  act(() => requestChatwootOpen());
  expect(document.getElementById('baci-chatwoot-sdk')).toBeTruthy();
});
it('does not change another store’s launcher', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  render(
    <ChatwootWidget config={config}>
      <SupportStatus />
    </ChatwootWidget>
  );
  expect(screen.getByTestId('launcher-suppressed')).toHaveTextContent('true');
});

it('does not run a preloaded SDK before explicit support activation', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  const sdk = document.createElement('script');
  sdk.id = 'baci-chatwoot-sdk';
  document.head.appendChild(sdk);
  const run = vi.fn();
  Object.assign(window, { chatwootSDK: { run } });
  render(
    <ChatwootWidget config={{ ...config, storeSlug: 'ogabassey' }}>
      <SupportStatus />
    </ChatwootWidget>
  );
  expect(run).not.toHaveBeenCalled();
  act(() => requestChatwootOpen());
  expect(run).toHaveBeenCalledTimes(1);
});

function SupportAction() {
  const support = useDirectChatSupport();
  return support === true ? (
    <button type="button" onClick={requestChatwootOpen}>
      Support
    </button>
  ) : support === 'contact' ? (
    <span>Contact fallback</span>
  ) : null;
}

it('keeps explicit support usable after an SDK download failure without retrying automatically', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  render(
    <ChatwootWidget config={{ ...config, storeSlug: 'ogabassey' }}>
      <SupportAction />
    </ChatwootWidget>
  );
  act(() => screen.getByRole('button').click());
  const first = document.getElementById('baci-chatwoot-sdk');
  expect(first).toBeTruthy();
  act(() => {
    first?.dispatchEvent(new Event('error'));
  });
  expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  expect(screen.getByRole('button', { name: 'Support' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute(
    'href',
    '/ogabassey/contact'
  );
  expect(screen.getByRole('alert')).toHaveTextContent('could not load');
  act(() => screen.getByRole('button', { name: 'Retry support' }).click());
  expect(document.getElementById('baci-chatwoot-sdk')).toBeTruthy();
  expect(document.getElementById('baci-chatwoot-sdk')).not.toBe(first);
  act(() => {
    document
      .getElementById('baci-chatwoot-sdk')
      ?.dispatchEvent(new Event('error'));
  });
  act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
  expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  act(() => screen.getByRole('button', { name: 'Support' }).click());
  expect(document.getElementById('baci-chatwoot-sdk')).toBeTruthy();
});

it.each([
  true,
  false,
])('offers contact without an inbox, pending %s', (pending) => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  render(
    <ChatwootWidget
      config={null}
      configPending={pending}
      storefrontSlug="ogabassey"
    >
      <SupportStatus />
      <SupportAction />
    </ChatwootWidget>
  );
  if (pending) expect(screen.queryByText('Contact fallback')).toBeNull();
  else expect(screen.getByText('Contact fallback')).toBeVisible();
  expect(screen.getByTestId('launcher-suppressed')).toHaveTextContent('false');
});

it('keeps direct chat and the contact fallback when the inbox lacks a store binding', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  // Simulate a legacy payload that predates the required store binding.
  const unbound = { ...config };
  Reflect.deleteProperty(unbound, 'storeSlug');
  render(
    <ChatwootWidget config={unbound} storefrontSlug="ogabassey">
      <SupportStatus />
      <SupportAction />
    </ChatwootWidget>
  );
  expect(screen.getByText('Contact fallback')).toBeVisible();
  expect(screen.getByTestId('launcher-suppressed')).toHaveTextContent('false');
  act(() => requestChatwootOpen());
  expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
});

it.each([
  'throws',
  'never ready',
  'invalid tenant',
  'toggle throws',
])('offers contact after explicit support when SDK %s', (failure) => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  const run = vi.fn(() => {
    if (failure === 'throws') throw new Error('not ready');
    if (failure === 'toggle throws')
      Object.assign(window, {
        $chatwoot: {
          websiteToken: config.websiteToken,
          baseUrl: config.platformOrigin,
          toggle: () => {
            throw new Error('iframe unavailable');
          },
        },
      });
  });
  Object.assign(window, { chatwootSDK: { run } });
  render(
    <ChatwootWidget config={{ ...config, storeSlug: 'ogabassey' }}>
      <SupportAction />
    </ChatwootWidget>
  );
  act(() => requestChatwootOpen());
  act(() => {
    document
      .getElementById('baci-chatwoot-sdk')
      ?.dispatchEvent(new Event('load'));
  });
  expect(run).toHaveBeenCalledOnce();
  if (failure === 'invalid tenant' || failure === 'toggle throws')
    act(() => {
      window.dispatchEvent(new Event('chatwoot:ready'));
    });
  if (failure === 'never ready') act(() => vi.advanceTimersByTime(15000));
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute(
    'href',
    '/ogabassey/contact'
  );
  expect(run).toHaveBeenCalledOnce();
});
