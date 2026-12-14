// @vitest-environment-options {"url":"https://shop.example.com"}
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatwootWidget, requestChatwootOpen } from './chatwoot-widget';
import {
  config,
  resetChatwootGlobals,
  SupportStatus,
} from './chatwoot-widget.test-support';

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
