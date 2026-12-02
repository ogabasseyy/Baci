// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForPostLcpTurn } from './wait-for-post-lcp-turn';

describe('waitForPostLcpTurn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for the stagger delay before resolving', async () => {
    let resolved = false;
    const pending = waitForPostLcpTurn(150).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(149);
    expect(resolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(resolved).toBe(true);
  });

  it('yields into requestIdleCallback when useIdleCallback is enabled', async () => {
    let idleCallback: IdleRequestCallback | undefined;
    const requestIdleCallback = vi.fn((cb: IdleRequestCallback) => {
      idleCallback = cb;
      return 42;
    });
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal('requestIdleCallback', requestIdleCallback);
    vi.stubGlobal('cancelIdleCallback', cancelIdleCallback);

    let resolved = false;
    const pending = waitForPostLcpTurn(300, {
      useIdleCallback: true,
      idleTimeoutMs: 120,
    }).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(300);
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 120,
    });
    expect(resolved).toBe(false);

    idleCallback?.({ didTimeout: false, timeRemaining: () => 50 });
    await pending;
    expect(resolved).toBe(true);
  });

  it('cancels pending timer and idle callback when aborted', async () => {
    const controller = new AbortController();
    let resolved = false;
    const pending = waitForPostLcpTurn(500, {
      signal: controller.signal,
    }).then(() => {
      resolved = true;
    });

    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await pending;
    expect(resolved).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves immediately on user interaction when cancelOnInteraction is enabled', async () => {
    let resolved = false;
    const pending = waitForPostLcpTurn(500, {
      cancelOnInteraction: true,
    }).then(() => {
      resolved = true;
    });

    expect(vi.getTimerCount()).toBe(1);
    window.dispatchEvent(new Event('pointerdown'));
    await pending;

    expect(resolved).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
