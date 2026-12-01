// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PIXEL_IDLE_DELAY_MS,
  DEFAULT_PIXEL_IDLE_TIMEOUT_MS,
  scheduleMarketingPixelLoad,
} from './schedule-marketing-pixel-load';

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
});

describe('scheduleMarketingPixelLoad', () => {
  it('returns a no-op canceller during SSR without window', () => {
    vi.stubGlobal('window', undefined);
    const onTrigger = vi.fn();

    const cancel = scheduleMarketingPixelLoad(onTrigger);
    cancel();

    expect(onTrigger).not.toHaveBeenCalled();
  });

  it.each([
    'pointerdown',
    'keydown',
    'touchstart',
    'scroll',
  ] as const)('triggers immediately on first %s interaction', (eventName) => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    const cancel = scheduleMarketingPixelLoad(onTrigger);
    expect(onTrigger).not.toHaveBeenCalled();

    window.dispatchEvent(new Event(eventName));
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('interaction');

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS + 5_000);
    expect(onTrigger).toHaveBeenCalledOnce();
    cancel();
  });

  it('triggers after window.load + idle delay + requestIdleCallback when no interaction occurs', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    scheduleMarketingPixelLoad(onTrigger);

    vi.advanceTimersByTime(10_000);
    expect(onTrigger).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    expect(idle.request).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(idle.request).toHaveBeenCalledOnce();
    expect(idle.request).toHaveBeenCalledWith(expect.any(Function), {
      timeout: DEFAULT_PIXEL_IDLE_TIMEOUT_MS,
    });
    expect(onTrigger).not.toHaveBeenCalled();

    idle.run();
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it('cancels listeners, timers, and idle callbacks on teardown', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    const cancel = scheduleMarketingPixelLoad(onTrigger);
    vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS);
    expect(idle.request).toHaveBeenCalledOnce();

    cancel();
    idle.run();
    expect(idle.cancel).toHaveBeenCalledOnce();
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('stays dormant while document.prerendering is true until activation', () => {
    vi.useFakeTimers();
    setDocumentPrerendering(true);
    const onTrigger = vi.fn();

    const cancel = scheduleMarketingPixelLoad(onTrigger);
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(10_000);
    expect(onTrigger).not.toHaveBeenCalled();

    setDocumentPrerendering(false);
    document.dispatchEvent(new Event('prerenderingchange'));
    vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS);
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
    cancel();
  });
});
