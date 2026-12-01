// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { schedulePostLoadTrigger } from './schedule-post-load-trigger';

function stubRequestIdleCallback() {
  let pending: (() => void) | undefined;
  const request = vi.fn((callback: () => void) => {
    pending = callback;
    return 42;
  });
  const cancel = vi.fn();

  vi.stubGlobal('requestIdleCallback', request);
  vi.stubGlobal('cancelIdleCallback', cancel);

  return {
    request,
    cancel,
    run: () => pending?.(),
  };
}

function setDocumentPrerendering(value: boolean): void {
  Object.defineProperty(document, 'prerendering', {
    configurable: true,
    value,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'prerendering');
  document.body.innerHTML = '';
});

describe('schedulePostLoadTrigger', () => {
  it('returns a no-op canceller and never triggers during SSR without window', () => {
    vi.stubGlobal('window', undefined);
    const onTrigger = vi.fn();

    const cancel = schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    cancel();

    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('returns a no-op canceller when document is undefined', () => {
    vi.stubGlobal('document', undefined);
    const onTrigger = vi.fn();

    const cancel = schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    cancel();

    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('clamps negative idleDelayMs and idleTimeoutMs to 0', () => {
    vi.useFakeTimers();
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: -100,
      idleTimeoutMs: -50,
    });
    vi.advanceTimersByTime(0);

    expect(idle.request).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 0,
    });
    idle.run();
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it.each([
    ['pointerdown', () => window.dispatchEvent(new Event('pointerdown'))],
    ['keydown', () => window.dispatchEvent(new Event('keydown'))],
    ['touchstart', () => window.dispatchEvent(new Event('touchstart'))],
    ['scroll', () => window.dispatchEvent(new Event('scroll'))],
  ] as const)('triggers once on first %s interaction and ignores follow-up triggers', (_name, dispatch) => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    dispatch();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(10_000);

    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('interaction');
  });

  it('waits for window.load plus delay and requestIdleCallback before firing idle', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 3_500,
      idleTimeoutMs: 1_500,
    });
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(3_499);
    expect(idle.request).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(idle.request).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 1_500,
    });
    expect(onTrigger).not.toHaveBeenCalled();

    idle.run();
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it('cleans up listeners, timers, and idle callbacks on cancel and while prerendering', () => {
    vi.useFakeTimers();
    setDocumentPrerendering(true);
    const idle = stubRequestIdleCallback();
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const onTrigger = vi.fn();

    const cancelPrerender = schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    cancelPrerender();
    setDocumentPrerendering(false);
    document.dispatchEvent(new Event('prerenderingchange'));
    vi.advanceTimersByTime(10_000);
    expect(onTrigger).not.toHaveBeenCalled();

    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const cancelPreLoad = schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    cancelPreLoad();
    expect(removeSpy).toHaveBeenCalledWith('load', expect.any(Function));

    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    const cancelPostDelay = schedulePostLoadTrigger(onTrigger, {
      idleDelayMs: 4_000,
      idleTimeoutMs: 2_000,
    });
    vi.advanceTimersByTime(4_000);
    expect(idle.request).toHaveBeenCalledOnce();
    cancelPostDelay();
    idle.run();
    expect(idle.cancel).toHaveBeenCalledOnce();
    expect(onTrigger).not.toHaveBeenCalled();
  });
});
