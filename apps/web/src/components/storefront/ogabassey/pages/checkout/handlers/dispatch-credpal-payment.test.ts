import { beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentDispatchContext } from './checkout-payment-dispatch-context.test-support';

describe('dispatchCredpalPayment', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('opens CredPal without awaiting analytics modules and loads them on callback', async () => {
    let resolveCompleted!: (m: { captureCheckoutPaymentCompleted: unknown }) => void;
    let resolveFailed!: (m: { captureCheckoutPaymentFailed: unknown }) => void;
    const completedSpy = vi.fn();
    const failedSpy = vi.fn();
    const openIsolatedCredpal = vi.fn();
    vi.doMock('./open-checkout-credpal', () => ({
      openCheckoutCredpal: openIsolatedCredpal,
    }));
    vi.doMock(
      '../capture-checkout-payment-completed',
      () =>
        new Promise<{ captureCheckoutPaymentCompleted: unknown }>((resolve) => {
          resolveCompleted = resolve;
        })
    );
    vi.doMock(
      '../capture-checkout-payment-failed',
      () =>
        new Promise<{ captureCheckoutPaymentFailed: unknown }>((resolve) => {
          resolveFailed = resolve;
        })
    );

    const { dispatchCredpalPayment } = await import(
      './dispatch-credpal-payment'
    );
    const context = paymentDispatchContext();
    context.paymentMethod = 'credpal';
    const releaseLock = vi.fn(() => {
      context.isOrderInFlightRef.current = false;
    });

    await dispatchCredpalPayment(context, releaseLock);
    expect(openIsolatedCredpal).toHaveBeenCalledOnce();

    const options = openIsolatedCredpal.mock.calls[0][0];
    options.onPaymentCompleted('cred-ref');
    options.onPaymentFailed();
    await vi.waitFor(() => {
      expect(resolveCompleted).toBeTypeOf('function');
      expect(resolveFailed).toBeTypeOf('function');
    });
    resolveCompleted({ captureCheckoutPaymentCompleted: completedSpy });
    resolveFailed({ captureCheckoutPaymentFailed: failedSpy });
    await vi.waitFor(() => expect(completedSpy).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(failedSpy).toHaveBeenCalledOnce());

    options.releaseSubmitLock();
    expect(releaseLock).toHaveBeenCalledOnce();
    expect(context.isOrderInFlightRef.current).toBe(false);

    vi.doUnmock('./open-checkout-credpal');
    vi.doUnmock('../capture-checkout-payment-completed');
    vi.doUnmock('../capture-checkout-payment-failed');
  });
});
