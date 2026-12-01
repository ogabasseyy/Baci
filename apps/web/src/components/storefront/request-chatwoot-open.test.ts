// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHATWOOT_OPEN_EVENT,
  requestChatwootOpen,
} from './request-chatwoot-open';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestChatwootOpen', () => {
  it('is a safe no-op during SSR when window is undefined', () => {
    vi.stubGlobal('window', undefined);
    expect(() => requestChatwootOpen()).not.toThrow();
  });

  it('dispatches the baci:chatwoot-open event on window', () => {
    const listener = vi.fn();
    window.addEventListener(CHATWOOT_OPEN_EVENT, listener);

    requestChatwootOpen();

    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener(CHATWOOT_OPEN_EVENT, listener);
  });
});
