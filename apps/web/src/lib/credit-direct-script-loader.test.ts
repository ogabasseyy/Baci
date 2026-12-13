// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isCreditDirectLoaded,
  loadCreditDirectScript,
  openCreditDirectCheckout,
} from './credit-direct-client';

const CREDIT_DIRECT_SCRIPT_URL =
  'https://checkout.creditdirect.ng/bnpl/checkout.min.js';

function createMockConnect() {
  return function MockConnect() {
    return {
      open: vi.fn(),
      setup: vi.fn(),
    };
  } as unknown as typeof window.Connect;
}

function spyHeadAppend(
  onAppend?: (script: HTMLScriptElement, callIndex: number) => void
) {
  const originalAppendChild = document.head.appendChild.bind(document.head);
  const appendedScripts: HTMLScriptElement[] = [];
  const spy = vi
    .spyOn(document.head, 'appendChild')
    .mockImplementation((node) => {
      const result = originalAppendChild(node);
      const script = node as HTMLScriptElement;
      appendedScripts.push(script);
      onAppend?.(script, appendedScripts.length);
      return result;
    });
  return { appendedScripts, spy };
}

describe('loadCreditDirectScript resilience', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    document
      .querySelectorAll(`script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`)
      .forEach((script) => {
        script.remove();
      });
    delete window.Connect;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document
      .querySelectorAll(`script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`)
      .forEach((script) => {
        script.remove();
      });
    delete window.Connect;
  });

  it('retries transient script load errors with backoff and removes failed nodes', async () => {
    const { appendedScripts, spy: appendSpy } = spyHeadAppend();

    const promise = loadCreditDirectScript();

    // Attempt 1 fails immediately
    expect(appendedScripts).toHaveLength(1);
    expect(appendedScripts[0].isConnected).toBe(true);
    appendedScripts[0].dispatchEvent(new Event('error'));
    await Promise.resolve();

    // Failed script node should be cleaned up and retry scheduled after backoff
    expect(appendedScripts[0].isConnected).toBe(false);
    await vi.advanceTimersByTimeAsync(299);
    expect(appendedScripts).toHaveLength(1);

    // Attempt 2 fires after 300ms backoff and also fails
    await vi.advanceTimersByTimeAsync(1);
    expect(appendedScripts).toHaveLength(2);
    expect(appendedScripts[1].isConnected).toBe(true);
    appendedScripts[1].dispatchEvent(new Event('error'));
    await Promise.resolve();
    expect(appendedScripts[1].isConnected).toBe(false);

    // Attempt 3 fires after 600ms backoff and succeeds
    await vi.advanceTimersByTimeAsync(599);
    expect(appendedScripts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(appendedScripts).toHaveLength(3);

    window.Connect = createMockConnect();
    appendedScripts[2].dispatchEvent(new Event('load'));

    await expect(promise).resolves.toBeUndefined();
    expect(isCreditDirectLoaded()).toBe(true);
    expect(appendSpy).toHaveBeenCalledTimes(3);
  });

  it('removes the script element after exhausting retries so a later manual retry works cleanly', async () => {
    const { spy: appendSpy } = spyHeadAppend((script, callIndex) => {
      if (callIndex <= 3) {
        script.dispatchEvent(new Event('error'));
      }
    });

    const firstAttempt = loadCreditDirectScript();
    const rejectionExpectation = expect(firstAttempt).rejects.toThrow(
      'Failed to load Credit Direct script'
    );
    await vi.advanceTimersByTimeAsync(1000);
    await rejectionExpectation;

    expect(
      document.querySelectorAll(`script[src="${CREDIT_DIRECT_SCRIPT_URL}"]`)
    ).toHaveLength(0);

    // Manual retry without page reload appends a fresh script and resolves cleanly
    const secondAttempt = loadCreditDirectScript();
    expect(appendSpy).toHaveBeenCalledTimes(4);
    const retryScript = appendSpy.mock.calls[3]?.[0] as HTMLScriptElement;
    window.Connect = createMockConnect();
    retryScript.dispatchEvent(new Event('load'));

    await expect(secondAttempt).resolves.toBeUndefined();
  });

  it('times out a stalled 3G script attempt, removes the stalled tag, and retries', async () => {
    const { appendedScripts } = spyHeadAppend();

    const promise = loadCreditDirectScript();
    expect(appendedScripts).toHaveLength(1);

    // Advance past 10s per-attempt timeout + 300ms retry delay
    await vi.advanceTimersByTimeAsync(10_000);
    expect(appendedScripts[0].isConnected).toBe(false);
    await vi.advanceTimersByTimeAsync(300);

    expect(appendedScripts).toHaveLength(2);
    window.Connect = createMockConnect();
    appendedScripts[1].dispatchEvent(new Event('load'));

    await expect(promise).resolves.toBeUndefined();
  });

  it('treats load without window.Connect as a failed attempt and retries', async () => {
    const { appendedScripts } = spyHeadAppend();

    const promise = loadCreditDirectScript();
    expect(appendedScripts).toHaveLength(1);

    // Load fires without initializing window.Connect
    appendedScripts[0].dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(appendedScripts[0].isConnected).toBe(false);
    await vi.advanceTimersByTimeAsync(300);

    expect(appendedScripts).toHaveLength(2);
    window.Connect = createMockConnect();
    appendedScripts[1].dispatchEvent(new Event('load'));

    await expect(promise).resolves.toBeUndefined();
  });

  it('shares a single in-flight load across concurrent callers', async () => {
    const { appendedScripts } = spyHeadAppend();

    const first = loadCreditDirectScript();
    const second = loadCreditDirectScript();

    expect(appendedScripts).toHaveLength(1);

    // Attempt 1 fails; both callers wait on Attempt 2
    appendedScripts[0].dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(300);
    expect(appendedScripts).toHaveLength(2);

    window.Connect = createMockConnect();
    appendedScripts[1].dispatchEvent(new Event('load'));

    await expect(Promise.all([first, second])).resolves.toEqual([
      undefined,
      undefined,
    ]);
  });

  it('recovers when a pre-existing script tag fails instead of staying wedged', async () => {
    const staleScript = document.createElement('script');
    staleScript.src = CREDIT_DIRECT_SCRIPT_URL;
    document.head.appendChild(staleScript);

    const { appendedScripts } = spyHeadAppend();

    const promise = loadCreditDirectScript();
    expect(appendedScripts).toHaveLength(0);

    staleScript.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(300);

    expect(staleScript.isConnected).toBe(false);
    expect(appendedScripts).toHaveLength(1);

    window.Connect = createMockConnect();
    appendedScripts[0].dispatchEvent(new Event('load'));

    await expect(promise).resolves.toBeUndefined();
  });

  it('opens checkout automatically when openCreditDirectCheckout recovers on retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          amount: 530168.18,
          isLive: true,
          publicKey: 'cd-public-key',
          sessionId: 'session-retry',
          signature: 'signature-retry',
        }),
      })
    );

    const open = vi.fn();
    const setup = vi.fn();
    spyHeadAppend((script, callIndex) => {
      if (callIndex === 1) {
        script.dispatchEvent(new Event('error'));
      } else {
        window.Connect = function MockConnect() {
          return { open, setup };
        } as unknown as typeof window.Connect;
        script.dispatchEvent(new Event('load'));
      }
    });

    const onError = vi.fn();
    const checkoutPromise = openCreditDirectCheckout({
      amount: 530168.18,
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      customerPhone: '08012345678',
      items: [{ id: 'p1', name: 'Phone', price: 530168.18, quantity: 1 }],
      merchantSlug: 'ogabassey',
      orderId: 'order-retry',
      trackingToken: 'tracking-retry',
      onClose: vi.fn(),
      onError,
      onPopup: vi.fn(),
      onSuccess: vi.fn(),
    });

    await vi.advanceTimersByTimeAsync(300);
    await checkoutPromise;

    expect(onError).not.toHaveBeenCalled();
    expect(setup).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('resolves instead of rejecting if window.Connect initializes while the final attempt fails', async () => {
    const { appendedScripts } = spyHeadAppend();

    const promise = loadCreditDirectScript();

    // Attempt 1 & Attempt 2 fail
    expect(appendedScripts).toHaveLength(1);
    appendedScripts[0].dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(300);

    expect(appendedScripts).toHaveLength(2);
    appendedScripts[1].dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(600);

    // Attempt 3 is pending; an earlier timed-out script initializes Connect late
    // before attempt 3 times out.
    expect(appendedScripts).toHaveLength(3);
    const resolutionExpectation = expect(promise).resolves.toBeUndefined();
    window.Connect = createMockConnect();
    await vi.advanceTimersByTimeAsync(20_000);

    await resolutionExpectation;
    expect(isCreditDirectLoaded()).toBe(true);
  });

  it('uses a cache-busting retry query param on retries and reports distinct timeout errors', async () => {
    const { appendedScripts } = spyHeadAppend();

    const promise = loadCreditDirectScript();
    const rejectionExpectation = expect(promise).rejects.toThrow(
      'Timed out loading Credit Direct script'
    );

    expect(appendedScripts[0].src).toBe(CREDIT_DIRECT_SCRIPT_URL);
    await vi.advanceTimersByTimeAsync(10_000 + 300);

    expect(appendedScripts[1].src).toBe(`${CREDIT_DIRECT_SCRIPT_URL}?retry=1`);
    await vi.advanceTimersByTimeAsync(15_000 + 600);

    expect(appendedScripts[2].src).toBe(`${CREDIT_DIRECT_SCRIPT_URL}?retry=2`);
    await vi.advanceTimersByTimeAsync(20_000);

    await rejectionExpectation;
    expect(
      document.querySelectorAll(`script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`)
    ).toHaveLength(0);
  });
});
