// @vitest-environment-options {"url":"https://shop.example.com"}
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetChatwootGlobals } from './chatwoot-widget.test-support';
import { clearPreviousChatwootTenant } from './clear-previous-chatwoot-tenant';
import type { ChatwootWidgetWindow } from './run-chatwoot-widget-sdk';

beforeEach(() => {
  resetChatwootGlobals();
  document.body.innerHTML = '';
});

describe('clearPreviousChatwootTenant', () => {
  it('hides the bubble and returns false when reset() is unavailable', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const toggleBubbleVisibility = vi.fn();
    widgetWindow.$chatwoot = { toggleBubbleVisibility };

    expect(clearPreviousChatwootTenant(widgetWindow)).toBe(false);
    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
  });

  it('hides the bubble and returns false when reset() throws', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const toggleBubbleVisibility = vi.fn(() => {
      throw new Error('no holder');
    });
    widgetWindow.$chatwoot = {
      reset: vi.fn(() => {
        throw new Error('reset failed');
      }),
      toggleBubbleVisibility,
    };

    expect(clearPreviousChatwootTenant(widgetWindow)).toBe(false);
    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
  });

  it('resets, seals, and clears tenant ownership when reset() succeeds', () => {
    const widgetWindow = window as ChatwootWidgetWindow;
    const reset = vi.fn();
    const toggleBubbleVisibility = vi.fn();
    widgetWindow.$chatwoot = { reset, toggleBubbleVisibility };
    widgetWindow.__baciChatwootRunStarted = true;
    widgetWindow.__baciChatwootConfigKey = 'tenant-a';
    widgetWindow.__baciChatwootReadyKey = 'tenant-a';

    const holder = document.createElement('div');
    holder.className = 'woot--bubble-holder';
    document.body.appendChild(holder);

    expect(clearPreviousChatwootTenant(widgetWindow)).toBe(true);
    expect(reset).toHaveBeenCalledOnce();
    expect(toggleBubbleVisibility).toHaveBeenCalledWith('hide');
    expect(document.querySelector('.woot--bubble-holder')).toBeNull();
    expect(widgetWindow.__baciChatwootRunStarted).toBe(false);
    expect(widgetWindow.__baciChatwootConfigKey).toBeUndefined();
    expect(widgetWindow.__baciChatwootReadyKey).toBeUndefined();
  });
});
