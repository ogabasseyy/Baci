import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasGptPageInteracted,
  observeGptPageLifecycle,
  resolveGptIdleDelayMs,
} from './gpt-page-lifecycle';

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

describe('gpt-page-lifecycle', () => {
  it('returns a no-op cleanup in SSR without window', () => {
    vi.stubGlobal('window', undefined);

    const stop = observeGptPageLifecycle();
    stop();

    expect(hasGptPageInteracted()).toBe(false);
    expect(resolveGptIdleDelayMs(4_000)).toBe(4_000);
  });

  it('tracks first interaction after activation and resets on final cleanup', () => {
    const stop = observeGptPageLifecycle();
    expect(hasGptPageInteracted()).toBe(false);

    window.dispatchEvent(new Event('scroll'));
    expect(hasGptPageInteracted()).toBe(true);

    // Double cleanup is idempotent and resets state when refcount hits zero.
    stop();
    stop();
    expect(hasGptPageInteracted()).toBe(false);
  });

  it('keeps state active while overlapping observers remain mounted', () => {
    const stopFirst = observeGptPageLifecycle();
    const stopSecond = observeGptPageLifecycle();

    window.dispatchEvent(new Event('pointerdown'));
    expect(hasGptPageInteracted()).toBe(true);

    stopFirst();
    expect(hasGptPageInteracted()).toBe(true);

    stopSecond();
    expect(hasGptPageInteracted()).toBe(false);
  });

  it('subtracts elapsed time since window.load from the GPT idle delay', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    const stop = observeGptPageLifecycle();
    expect(resolveGptIdleDelayMs(4_000)).toBe(4_000);

    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    window.dispatchEvent(new Event('load'));
    expect(resolveGptIdleDelayMs(4_000)).toBe(4_000);

    vi.advanceTimersByTime(1_500);
    expect(resolveGptIdleDelayMs(4_000)).toBe(2_500);

    vi.advanceTimersByTime(3_000);
    expect(resolveGptIdleDelayMs(4_000)).toBe(0);
    expect(resolveGptIdleDelayMs(-10)).toBe(0);

    stop();
    expect(resolveGptIdleDelayMs(4_000)).toBe(4_000);
  });

  it('ignores interactions and load timestamps while document.prerendering is true', () => {
    vi.useFakeTimers();
    setDocumentPrerendering(true);

    const stop = observeGptPageLifecycle();
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(2_000);

    expect(hasGptPageInteracted()).toBe(false);
    expect(resolveGptIdleDelayMs(4_000)).toBe(4_000);

    setDocumentPrerendering(false);
    document.dispatchEvent(new Event('prerenderingchange'));
    window.dispatchEvent(new Event('keydown'));

    expect(hasGptPageInteracted()).toBe(true);
    stop();
  });

  it('uses navigation loadEventEnd when mounting after window.load and clamps by activationStart', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    vi.spyOn(performance, 'now').mockReturnValue(5_000);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { loadEventEnd: 2_500 } as PerformanceNavigationTiming,
    ]);

    const stopLate = observeGptPageLifecycle();
    expect(resolveGptIdleDelayMs(4_000)).toBe(1_500);
    stopLate();

    vi.spyOn(performance, 'now').mockReturnValue(10_500);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      {
        activationStart: 10_000,
        loadEventEnd: 1_500,
      } as unknown as PerformanceNavigationTiming,
    ]);

    const stopPrerendered = observeGptPageLifecycle();
    expect(resolveGptIdleDelayMs(4_000)).toBe(3_500);
    stopPrerendered();
  });
});
