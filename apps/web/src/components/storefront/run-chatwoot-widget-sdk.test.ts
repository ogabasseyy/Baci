// @vitest-environment-options {"url":"https://shop.example.com"}
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetChatwootGlobals } from './chatwoot-widget.test-support';
import {
  type ChatwootWidgetWindow,
  runChatwootWidgetSdk,
} from './run-chatwoot-widget-sdk';

const baseParams = {
  configKey:
    'https://support.example.com|https://shop.example.com|public-widget-token-123456',
  websiteToken: 'public-widget-token-123456',
  platformOrigin: 'https://support.example.com',
};

beforeEach(() => {
  resetChatwootGlobals();
  window.sessionStorage.clear();
});

describe('runChatwootWidgetSdk', () => {
  it('returns whether a run already started when chatwootSDK is absent', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    expect(runChatwootWidgetSdk({ widgetWindow, ...baseParams })).toBe(false);

    widgetWindow.__baciChatwootRunStarted = true;
    expect(runChatwootWidgetSdk({ widgetWindow, ...baseParams })).toBe(true);
  });

  it('claims tenant ownership and initializes chatwootSDK for a matching widget', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const run = vi.fn(({ websiteToken, baseUrl }) => {
      widgetWindow.$chatwoot = { websiteToken, baseUrl };
    });
    widgetWindow.chatwootSDK = { run };

    const ok = runChatwootWidgetSdk({ widgetWindow, ...baseParams });

    expect(ok).toBe(true);
    expect(run).toHaveBeenCalledWith({
      websiteToken: baseParams.websiteToken,
      baseUrl: baseParams.platformOrigin,
    });
    expect(widgetWindow.__baciChatwootRunStarted).toBe(true);
    expect(widgetWindow.__baciChatwootConfigKey).toBe(baseParams.configKey);
  });

  it('fails closed when a foreign $chatwoot instance already exists before run', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const toggleBubbleVisibility = vi.fn(() => {
      throw new Error('no holder');
    });
    widgetWindow.chatwootSDK = { run: vi.fn() };
    widgetWindow.$chatwoot = { toggleBubbleVisibility };

    const ok = runChatwootWidgetSdk({ widgetWindow, ...baseParams });

    expect(ok).toBe(false);
    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
    expect(widgetWindow.chatwootSDK.run).not.toHaveBeenCalled();
  });

  it('clears ownership and hides the bubble when initialized identity mismatches', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const toggleBubbleVisibility = vi.fn();
    widgetWindow.chatwootSDK = {
      run: () => {
        widgetWindow.$chatwoot = {
          websiteToken: 'wrong-token-1234567890',
          baseUrl: baseParams.platformOrigin,
          toggleBubbleVisibility,
        };
      },
    };

    const ok = runChatwootWidgetSdk({ widgetWindow, ...baseParams });

    expect(ok).toBe(false);
    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
    expect(widgetWindow.__baciChatwootRunStarted).toBe(false);
    expect(widgetWindow.__baciChatwootConfigKey).toBeUndefined();
    expect(widgetWindow.__baciChatwootReadyKey).toBeUndefined();
  });

  it('clears ownership and returns false when chatwootSDK.run throws', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    widgetWindow.chatwootSDK = {
      run: () => {
        throw new Error('boom');
      },
    };

    const ok = runChatwootWidgetSdk({ widgetWindow, ...baseParams });

    expect(ok).toBe(false);
    expect(widgetWindow.__baciChatwootRunStarted).toBe(false);
    expect(widgetWindow.__baciChatwootConfigKey).toBeUndefined();
  });
});
