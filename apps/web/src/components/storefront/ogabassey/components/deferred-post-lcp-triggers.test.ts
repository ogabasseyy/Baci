import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { armDeferredPostLcpTriggers } from './deferred-post-lcp-triggers';

const mocks = vi.hoisted(() => ({
  waitForLcpWindowEnd: vi.fn(async () => undefined),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcpWindowEnd,
}));

describe('armDeferredPostLcpTriggers', () => {
  let observerCallback: IntersectionObserverCallback | null = null;
  let disconnectSpy = vi.fn<() => void>();

  beforeEach(() => {
    vi.useFakeTimers();
    observerCallback = null;
    disconnectSpy = vi.fn<() => void>();
    mocks.waitForLcpWindowEnd.mockReset();
    mocks.waitForLcpWindowEnd.mockResolvedValue(undefined);

    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        observerCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        disconnectSpy();
      }
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('holds both timeout and viewport observer until LCP settles when deferTimeoutUntilLcp is true', async () => {
    let resolveLcp: () => void = () => undefined;
    mocks.waitForLcpWindowEnd.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        resolveLcp = () => resolve(undefined);
      })
    );

    const onActivate = vi.fn();
    const targetRef = { current: document.createElement('footer') };
    const disarm = armDeferredPostLcpTriggers({
      timeoutMs: 6000,
      deferTimeoutUntilLcp: true,
      viewportTargetRef: targetRef,
      viewportRootMargin: '400px 0px',
      onActivate,
    });

    vi.advanceTimersByTime(6000);
    expect(observerCallback).toBeNull();
    expect(onActivate).not.toHaveBeenCalled();

    resolveLcp();
    await Promise.resolve();

    expect(observerCallback).not.toBeNull();
    observerCallback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    expect(onActivate).toHaveBeenCalledOnce();

    disarm();
    expect(disconnectSpy).toHaveBeenCalledOnce();
  });

  it('does not arm timers or observers if disarmed before LCP settles', async () => {
    let resolveLcp: () => void = () => undefined;
    mocks.waitForLcpWindowEnd.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        resolveLcp = () => resolve(undefined);
      })
    );

    const onActivate = vi.fn();
    const disarm = armDeferredPostLcpTriggers({
      timeoutMs: 6000,
      deferTimeoutUntilLcp: true,
      viewportRootMargin: '400px 0px',
      onActivate,
    });

    disarm();
    resolveLcp();
    await Promise.resolve();
    vi.advanceTimersByTime(6000);

    expect(onActivate).not.toHaveBeenCalled();
  });
});
