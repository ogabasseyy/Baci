// @vitest-environment-options {"url":"https://shop.example.com"}
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, resetChatwootGlobals } from './chatwoot-widget.test-support';
import { requestChatwootOpen } from './request-chatwoot-open';
import { useChatwootWidgetLifecycle } from './use-chatwoot-widget-lifecycle';

vi.mock('next/navigation', () => ({ usePathname: () => '/shop' }));
vi.mock('./reload-chatwoot-tenant-document', () => ({
  reloadChatwootTenantDocument: vi.fn(),
}));

beforeEach(resetChatwootGlobals);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useChatwootWidgetLifecycle', () => {
  it('stays inactive and loads nothing without a tenant config', () => {
    const { result } = renderHook(() => useChatwootWidgetLifecycle(null));

    expect(result.current).toBe(false);
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  });

  it('becomes active only after the SDK runs and reports ready', () => {
    const w = window as Window & {
      chatwootSDK?: { run: (o: Record<string, string>) => void };
      $chatwoot?: Record<string, unknown>;
    };
    w.chatwootSDK = {
      run: ({ websiteToken, baseUrl }) => {
        w.$chatwoot = { websiteToken, baseUrl };
      },
    };

    const { result } = renderHook(() => useChatwootWidgetLifecycle(config));
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    fireEvent.pointerDown(window);
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    expect(result.current).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('chatwoot:ready'));
    });

    expect(result.current).toBe(true);
  });

  it('ignores a pre-existing unowned widget even when toggleBubbleVisibility throws', () => {
    const toggleBubbleVisibility = vi.fn(() => {
      throw new Error('bubble holder missing');
    });
    (
      window as Window & {
        $chatwoot?: { toggleBubbleVisibility?: (v: 'show' | 'hide') => void };
      }
    ).$chatwoot = { toggleBubbleVisibility };

    const { result } = renderHook(() => useChatwootWidgetLifecycle(config));

    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
    expect(result.current).toBe(false);
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
  });

  it('ignores an unowned widget appearing before SDK run even when hide throws', () => {
    const toggleBubbleVisibility = vi.fn(() => {
      throw new Error('bubble holder missing');
    });
    const run = vi.fn();
    const w = window as Window & {
      chatwootSDK?: { run: (o: Record<string, string>) => void };
      $chatwoot?: { toggleBubbleVisibility?: (v: 'show' | 'hide') => void };
    };
    w.chatwootSDK = { run };

    const { result } = renderHook(() => useChatwootWidgetLifecycle(config));
    fireEvent.pointerDown(window);
    w.$chatwoot = { toggleBubbleVisibility };
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);

    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
    expect(run).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it('reports fallback when the SDK script errors or loads without initializing chatwootSDK', () => {
    const onFallbackKeyChange = vi.fn();
    const expectedKey = `${config.platformOrigin}|${config.storefrontOrigin}|${config.websiteToken}`;

    renderHook(() =>
      useChatwootWidgetLifecycle(config, { onFallbackKeyChange })
    );
    fireEvent.pointerDown(window);
    const script = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    expect(script).not.toBeNull();
    expect(onFallbackKeyChange).toHaveBeenLastCalledWith(null);

    fireEvent.error(script);
    expect(onFallbackKeyChange).toHaveBeenLastCalledWith(expectedKey);
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    const onLoadMissingSdk = vi.fn();
    renderHook(() =>
      useChatwootWidgetLifecycle(config, {
        onFallbackKeyChange: onLoadMissingSdk,
      })
    );
    fireEvent.pointerDown(window);
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    expect(onLoadMissingSdk).toHaveBeenLastCalledWith(expectedKey);
  });

  it('recovers when the SDK script errors after cleanup removes effect listeners', () => {
    const onFallbackKeyChange = vi.fn();
    const view = renderHook(
      ({ nextConfig }) =>
        useChatwootWidgetLifecycle(nextConfig, { onFallbackKeyChange }),
      {
        initialProps: { nextConfig: config as typeof config | null },
      }
    );

    fireEvent.pointerDown(window);
    const script = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    expect(script).not.toBeNull();

    view.rerender({ nextConfig: null });
    fireEvent.error(script);
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    view.rerender({ nextConfig: config });
    fireEvent.pointerDown(window);
    const retriedScript = document.getElementById(
      'baci-chatwoot-sdk'
    ) as HTMLElement;
    expect(retriedScript).not.toBeNull();

    fireEvent.error(retriedScript);
    expect(onFallbackKeyChange).toHaveBeenLastCalledWith(
      `${config.platformOrigin}|${config.storefrontOrigin}|${config.websiteToken}`
    );
  });

  it('retries explicit open after run() falls back and keeps queued open when toggle throws', () => {
    const toggle = vi.fn().mockImplementationOnce(() => {
      throw new Error('widget iframe not mounted');
    });
    const run = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('transient SDK run failure');
      })
      .mockImplementationOnce(({ websiteToken, baseUrl }) => {
        (window as Window & { $chatwoot?: Record<string, unknown> }).$chatwoot =
          {
            websiteToken,
            baseUrl,
            toggle,
          };
      });
    (window as Window & { chatwootSDK?: { run: typeof run } }).chatwootSDK = {
      run,
    };

    const { result } = renderHook(() => useChatwootWidgetLifecycle(config));

    fireEvent.pointerDown(window);
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);

    // Explicit open retries after run() failure instead of staying stuck on loadTriggered.
    act(() => {
      requestChatwootOpen();
    });
    expect(run).toHaveBeenCalledTimes(2);

    // First ready triggers toggle(), which throws -> queued open stays armed for retry.
    act(() => {
      window.dispatchEvent(new Event('chatwoot:ready'));
    });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('chatwoot:ready'));
    });
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(toggle).toHaveBeenLastCalledWith('open');
  });

  it('invokes onLoadStart when widget boot begins before chatwoot:ready fires', () => {
    const onLoadStart = vi.fn();

    renderHook(() => useChatwootWidgetLifecycle(config, { onLoadStart }));

    expect(onLoadStart).not.toHaveBeenCalled();
    fireEvent.pointerDown(window);
    expect(onLoadStart).toHaveBeenCalledTimes(1);
    expect(document.getElementById('baci-chatwoot-sdk')).not.toBeNull();
  });
});
