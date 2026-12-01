// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindChatwootOpenTriggers,
  DEFAULT_CHATWOOT_IDLE_DELAY_MS,
  requestChatwootOpen,
  scheduleChatwootLoad,
} from './schedule-chatwoot-load';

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

describe('scheduleChatwootLoad', () => {
  it('returns a no-op canceller and never triggers during SSR without window', () => {
    vi.stubGlobal('window', undefined);
    const onTrigger = vi.fn();

    const cancel = scheduleChatwootLoad(onTrigger);
    cancel();

    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('does not trigger immediately on mount', () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    const cancel = scheduleChatwootLoad(onTrigger);

    expect(onTrigger).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS - 1);
    expect(onTrigger).not.toHaveBeenCalled();
    cancel();
  });

  it.each([
    ['pointerdown', () => window.dispatchEvent(new Event('pointerdown'))],
    ['keydown', () => window.dispatchEvent(new Event('keydown'))],
    ['touchstart', () => window.dispatchEvent(new Event('touchstart'))],
    ['scroll', () => window.dispatchEvent(new Event('scroll'))],
  ] as const)('triggers once on first %s interaction and ignores follow-up triggers', (_name, dispatch) => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    scheduleChatwootLoad(onTrigger);
    dispatch();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS + 5_000);

    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('interaction');
  });

  it('waits for window.load plus post-load delay and requestIdleCallback before falling back', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    scheduleChatwootLoad(onTrigger);
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).not.toHaveBeenCalled();
    expect(idle.request).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS - 1);
    expect(idle.request).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(idle.request).toHaveBeenCalledOnce();
    expect(onTrigger).not.toHaveBeenCalled();

    idle.run();
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it('fires on post-load timer when requestIdleCallback is unavailable', () => {
    vi.useFakeTimers();
    expect(window.requestIdleCallback).toBeUndefined();
    const onTrigger = vi.fn();

    scheduleChatwootLoad(onTrigger);
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS - 1);
    expect(onTrigger).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it('cleans up interaction listeners, load listener, timers, and idle callbacks on cancel', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const idle = stubRequestIdleCallback();
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    const onTrigger = vi.fn();

    const cancelPreLoad = scheduleChatwootLoad(onTrigger);
    cancelPreLoad();

    expect(removeSpy).toHaveBeenCalledWith('load', expect.any(Function));
    for (const eventName of [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ]) {
      expect(removeSpy).toHaveBeenCalledWith(eventName, expect.any(Function), {
        capture: true,
      });
    }

    window.dispatchEvent(new Event('load'));
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).not.toHaveBeenCalled();

    // Cancel while idle callback is pending after delay timer elapsed.
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    const cancelPostDelay = scheduleChatwootLoad(onTrigger);
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS);
    expect(idle.request).toHaveBeenCalledOnce();
    cancelPostDelay();
    idle.run();
    expect(idle.cancel).toHaveBeenCalledOnce();
    expect(onTrigger).not.toHaveBeenCalled();

    // Cancel while delay timer is pending clears the timeout.
    const cancelDuringDelay = scheduleChatwootLoad(onTrigger);
    cancelDuringDelay();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('passes an explicit idleTimeoutMs=0 through to requestIdleCallback without clamping to 1000', () => {
    vi.useFakeTimers();
    const idle = stubRequestIdleCallback();
    const onTrigger = vi.fn();

    scheduleChatwootLoad(onTrigger, { idleDelayMs: 100, idleTimeoutMs: 0 });
    vi.advanceTimersByTime(100);

    expect(idle.request).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 0,
    });
    idle.run();
    expect(onTrigger).toHaveBeenCalledWith('idle');
  });

  it('does not arm while document.prerendering is true and arms on activation', () => {
    vi.useFakeTimers();
    setDocumentPrerendering(true);
    const onTrigger = vi.fn();

    const cancel = scheduleChatwootLoad(onTrigger);
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).not.toHaveBeenCalled();

    setDocumentPrerendering(false);
    document.dispatchEvent(new Event('prerenderingchange'));
    vi.advanceTimersByTime(DEFAULT_CHATWOOT_IDLE_DELAY_MS);
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(onTrigger).toHaveBeenCalledWith('idle');
    cancel();
  });
});

describe('bindChatwootOpenTriggers', () => {
  it('fires on requestChatwootOpen() and [data-chatwoot-open] clicks and detaches cleanly', () => {
    const onOpen = vi.fn();
    const unbind = bindChatwootOpenTriggers(onOpen);

    const openBtn = document.createElement('button');
    openBtn.setAttribute('data-chatwoot-open', '');
    const nestedSpan = document.createElement('span');
    openBtn.appendChild(nestedSpan);
    const otherBtn = document.createElement('button');
    document.body.append(openBtn, otherBtn);

    otherBtn.click();
    expect(onOpen).not.toHaveBeenCalled();

    nestedSpan.addEventListener('click', (event) => event.stopPropagation());
    nestedSpan.click();
    requestChatwootOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);

    unbind();
    nestedSpan.click();
    requestChatwootOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
