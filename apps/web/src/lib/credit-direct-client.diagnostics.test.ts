// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCreditDirectCheckout } from './credit-direct-client';
import { resetCreditDirectScriptLoaderForTests } from './credit-direct-script-loader';

describe('openCreditDirectCheckout script-load diagnostics', () => {
  beforeEach(() => {
    resetCreditDirectScriptLoaderForTests();
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          amount: 530168.18,
          isLive: true,
          publicKey: 'cd-public-key',
          sessionId: 'session-diag',
          signature: 'sig-diag',
        }),
      })
    );
  });

  afterEach(() => {
    resetCreditDirectScriptLoaderForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.Connect;
  });

  it('forwards script-load diagnostics via onFailureDetails without changing the 1-arg onError contract', async () => {
    const appendSpy = vi
      .spyOn(document.head, 'appendChild')
      .mockImplementation((node) => {
        node.dispatchEvent(new Event('error'));
        return node;
      });
    const onError = vi.fn();
    const onFailureDetails = vi.fn();

    const checkoutPromise = openCreditDirectCheckout({
      amount: 530168.18,
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      customerPhone: '08012345678',
      items: [{ id: 'p1', name: 'Phone', price: 530168.18, quantity: 1 }],
      merchantSlug: 'ogabassey',
      orderId: 'order-diag-1',
      trackingToken: 'tracking-diag-1',
      onClose: vi.fn(),
      onError,
      onFailureDetails,
      onPopup: vi.fn(),
      onSuccess: vi.fn(),
    });

    await vi.advanceTimersByTimeAsync(2600);
    await checkoutPromise;

    expect(onFailureDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptCount: 3,
        elapsedMs: 2600,
        isOnline: true,
      })
    );
    expect(onError).toHaveBeenCalledWith('Failed to load Credit Direct script');
    appendSpy.mockRestore();
  });
});
