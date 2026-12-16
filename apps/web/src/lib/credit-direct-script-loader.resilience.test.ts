// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isCreditDirectLoaded,
  loadCreditDirectScript,
} from './credit-direct-client';
import { resetCreditDirectScriptLoaderForTests } from './credit-direct-script-loader';

const CREDIT_DIRECT_SCRIPT_URL =
  'https://checkout.creditdirect.ng/bnpl/checkout.min.js';

function createMockConnect() {
  return function MockConnect() {
    return { open: vi.fn(), setup: vi.fn() };
  } as unknown as typeof window.Connect;
}

function spyHeadAppend() {
  const originalAppendChild = document.head.appendChild.bind(document.head);
  const appendedScripts: HTMLScriptElement[] = [];
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    const result = originalAppendChild(node);
    appendedScripts.push(node as HTMLScriptElement);
    return result;
  });
  return { appendedScripts };
}

describe('loadCreditDirectScript preload isolation and diagnostics', () => {
  beforeEach(() => {
    resetCreditDirectScriptLoaderForTests();
    vi.useFakeTimers();
    vi.restoreAllMocks();
    for (const script of document.querySelectorAll(
      `script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`
    )) {
      script.remove();
    }
    delete window.Connect;
  });

  afterEach(() => {
    resetCreditDirectScriptLoaderForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
    for (const script of document.querySelectorAll(
      `script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`
    )) {
      script.remove();
    }
    delete window.Connect;
  });

  it('starts fresh launch attempts when an in-flight preload fails while launch is waiting', async () => {
    const { appendedScripts } = spyHeadAppend();

    const preloadPromise = loadCreditDirectScript({ preload: true });
    const launchPromise = loadCreditDirectScript();

    expect(appendedScripts).toHaveLength(1);

    appendedScripts[0].dispatchEvent(new Event('error'));
    await expect(preloadPromise).rejects.toThrow(
      'Failed to load Credit Direct script'
    );

    await Promise.resolve();
    expect(appendedScripts).toHaveLength(2);

    window.Connect = createMockConnect();
    appendedScripts[1].dispatchEvent(new Event('load'));

    await expect(launchPromise).resolves.toBeUndefined();
    expect(isCreditDirectLoaded()).toBe(true);
  });

  it('reuses a healthy in-flight preload without appending duplicate script tags', async () => {
    const { appendedScripts } = spyHeadAppend();

    const preloadPromise = loadCreditDirectScript({ preload: true });
    const launchPromise = loadCreditDirectScript();

    expect(appendedScripts).toHaveLength(1);
    window.Connect = createMockConnect();
    appendedScripts[0].dispatchEvent(new Event('load'));

    await expect(Promise.all([preloadPromise, launchPromise])).resolves.toEqual(
      [undefined, undefined]
    );
  });

  it('gives an explicit freshOnLaunch call a full fresh retry cycle even while preload is pending', async () => {
    const { appendedScripts } = spyHeadAppend();

    const preloadPromise = loadCreditDirectScript({ preload: true }).catch(
      () => undefined
    );
    const launchPromise = loadCreditDirectScript({ freshOnLaunch: true });

    expect(appendedScripts).toHaveLength(2);
    window.Connect = createMockConnect();
    appendedScripts[1].dispatchEvent(new Event('load'));

    await expect(launchPromise).resolves.toBeUndefined();
    await preloadPromise;
  });

  it('attaches bounded attemptCount, elapsedMs, isOnline, and preloadFailed diagnostics on failure', async () => {
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    try {
      const { appendedScripts } = spyHeadAppend();

      const preloadPromise = loadCreditDirectScript({ preload: true });
      expect(appendedScripts).toHaveLength(1);
      appendedScripts[0].dispatchEvent(new Event('error'));
      await expect(preloadPromise).rejects.toThrow(
        'Failed to load Credit Direct script'
      );

      const launchPromise = loadCreditDirectScript();
      let capturedError: unknown;
      const handledLaunch = launchPromise.catch((error) => {
        capturedError = error;
      });

      expect(appendedScripts).toHaveLength(2);
      appendedScripts[1].dispatchEvent(new Event('error'));
      await vi.advanceTimersByTimeAsync(800);

      expect(appendedScripts).toHaveLength(3);
      appendedScripts[2].dispatchEvent(new Event('error'));
      await vi.advanceTimersByTimeAsync(1800);

      expect(appendedScripts).toHaveLength(4);
      appendedScripts[3].dispatchEvent(new Event('error'));
      await handledLaunch;

      expect(capturedError).toBeInstanceOf(Error);
      expect((capturedError as Error).message).toBe(
        'Failed to load Credit Direct script'
      );
      expect(capturedError).toMatchObject({
        attemptCount: 3,
        elapsedMs: 2600,
        isOnline: false,
        preloadFailed: true,
      });
    } finally {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: originalOnLine,
      });
    }
  });
});
