// @vitest-environment-options {"url":"https://shop.example.com"}
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatwootWidget, requestChatwootOpen } from './chatwoot-widget';
import {
  config,
  resetChatwootGlobals,
  SupportStatus,
} from './chatwoot-widget.test-support';
import { DEFAULT_CHATWOOT_IDLE_DELAY_MS } from './schedule-chatwoot-load';

const mocks = vi.hoisted(() => ({ pathname: '/shop' }));

vi.mock('next/dynamic', async () => {
  const { createLazyDynamicMock } = await import(
    './lazy-dynamic-mock.test-support'
  );
  return createLazyDynamicMock();
});

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
}));

vi.mock('./ogabassey/components/chat/chatwoot-inline-cart-bridge', () => ({
  ChatwootInlineCartBridge: () => null,
}));

vi.mock('./reload-chatwoot-tenant-document', () => ({
  reloadChatwootTenantDocument: vi.fn(),
}));

type TestSdkWindow = Window & {
  chatwootSDK?: { run: (o: { websiteToken: string; baseUrl: string }) => void };
  $chatwoot?: {
    websiteToken?: string;
    baseUrl?: string;
    toggle?: ReturnType<typeof vi.fn>;
    toggleBubbleVisibility?: ReturnType<typeof vi.fn>;
  };
};

beforeEach(() => {
  mocks.pathname = '/shop';
  resetChatwootGlobals();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ChatwootWidget deferred initialization', () => {
  it('does not inject sdk.js on initial mount and injects only once across interactions', () => {
    vi.useFakeTimers();
    render(
      <ChatwootWidget config={config}>
        <SupportStatus />
      </ChatwootWidget>
    );

    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
    expect(screen.getByTestId('support-active')).toHaveTextContent('false');

    fireEvent.scroll(window);
    const scriptsAfterScroll = document.querySelectorAll('#baci-chatwoot-sdk');
    expect(scriptsAfterScroll).toHaveLength(1);

    fireEvent.pointerDown(window);
    fireEvent.keyDown(window);
    fireEvent.touchStart(window);
    fireEvent.load(scriptsAfterScroll[0]);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS + 5_000);
    });

    expect(document.querySelectorAll('#baci-chatwoot-sdk')).toHaveLength(1);
  });

  it('defers sdk.js until post-load idle fallback when user never interacts', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    render(
      <ChatwootWidget config={config}>
        <SupportStatus />
      </ChatwootWidget>
    );

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS - 1);
    });
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.getElementById('baci-chatwoot-sdk')).not.toBeNull();
  });

  it('loads immediately on explicit open trigger and opens once ready (or right away when already ready)', () => {
    const toggle = vi.fn();
    const w = window as TestSdkWindow;
    w.chatwootSDK = {
      run: ({ websiteToken, baseUrl }) => {
        w.$chatwoot = {
          websiteToken,
          baseUrl,
          toggle,
          toggleBubbleVisibility: vi.fn(),
        };
      },
    };

    render(
      <ChatwootWidget config={config}>
        <button type="button" data-chatwoot-open>
          Chat with us
        </button>
      </ChatwootWidget>
    );

    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    // Simulate real browser click sequence: pointerdown starts loading, then
    // click on [data-chatwoot-open] queues opening until chatwoot:ready.
    const trigger = screen.getByRole('button', { name: 'Chat with us' });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);

    const script = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    expect(script).not.toBeNull();
    expect(toggle).not.toHaveBeenCalled();

    fireEvent.load(script);
    fireEvent(window, new Event('chatwoot:ready'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledWith('open');

    // Subsequent explicit open requests open immediately without reloading.
    requestChatwootOpen();
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(toggle).toHaveBeenLastCalledWith('open');
  });

  it('preserves queued open across same-tenant navigation but scopes it away from a different tenant', () => {
    const toggle = vi.fn();
    const w = window as TestSdkWindow;
    w.chatwootSDK = {
      run: ({ websiteToken, baseUrl }) => {
        w.$chatwoot = {
          websiteToken,
          baseUrl,
          toggle,
          toggleBubbleVisibility: vi.fn(),
        };
      },
    };

    const view = render(
      <ChatwootWidget config={config}>
        <span>storefront</span>
      </ChatwootWidget>
    );

    requestChatwootOpen();
    const script = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    expect(script).not.toBeNull();

    // Same-tenant route change before sdk.js finishes preserves the queued open.
    mocks.pathname = '/shop/blog';
    view.rerender(
      <ChatwootWidget config={config}>
        <span>storefront</span>
      </ChatwootWidget>
    );
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    fireEvent(window, new Event('chatwoot:ready'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledWith('open');

    // Fresh download where tenant switches before sdk.js finishes does NOT auto-open B.
    resetChatwootGlobals();
    toggle.mockClear();
    w.chatwootSDK = {
      run: ({ websiteToken, baseUrl }) => {
        w.$chatwoot = {
          websiteToken,
          baseUrl,
          toggle,
          toggleBubbleVisibility: vi.fn(),
        };
      },
    };
    const nextConfig = {
      ...config,
      websiteToken: 'next-public-widget-token-123',
      storeSlug: 'next-shop',
    };
    const nextView = render(
      <ChatwootWidget config={config}>
        <span>storefront</span>
      </ChatwootWidget>
    );
    requestChatwootOpen();
    nextView.rerender(
      <ChatwootWidget config={nextConfig}>
        <span>next storefront</span>
      </ChatwootWidget>
    );

    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    fireEvent(window, new Event('chatwoot:ready'));
    expect(toggle).not.toHaveBeenCalled();
  });

  it('allows an explicit retry after an SDK script error and opens once ready', () => {
    const toggle = vi.fn();
    const w = window as TestSdkWindow;

    render(
      <ChatwootWidget config={config}>
        <SupportStatus />
      </ChatwootWidget>
    );

    fireEvent.pointerDown(window);
    const failedScript = document.getElementById(
      'baci-chatwoot-sdk'
    ) as HTMLElement;
    expect(failedScript).not.toBeNull();
    fireEvent.error(failedScript);
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    w.chatwootSDK = {
      run: ({ websiteToken, baseUrl }) => {
        w.$chatwoot = {
          websiteToken,
          baseUrl,
          toggle,
          toggleBubbleVisibility: vi.fn(),
        };
      },
    };
    requestChatwootOpen();

    const retryScript = document.getElementById(
      'baci-chatwoot-sdk'
    ) as HTMLElement;
    expect(retryScript).not.toBeNull();
    fireEvent.load(retryScript);
    fireEvent(window, new Event('chatwoot:ready'));

    expect(screen.getByTestId('support-active')).toHaveTextContent('true');
    expect(toggle).toHaveBeenCalledOnce();
    expect(toggle).toHaveBeenCalledWith('open');
  });

  it('cleans up deferred listeners and timers on unmount without late injection', () => {
    vi.useFakeTimers();
    const view = render(
      <ChatwootWidget config={config}>
        <span>storefront</span>
      </ChatwootWidget>
    );

    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
    view.unmount();

    fireEvent.pointerDown(window);
    fireEvent.scroll(window);
    requestChatwootOpen();
    act(() => {
      vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS + 5_000);
    });

    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  });
});
