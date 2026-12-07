import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureOxygenCheckoutSnapshot } from '@/components/payments/oxygen/oxygen-checkout-snapshot';
import { toast } from '@/hooks/use-toast';
import { dispatchCheckoutPayment } from '../handlers/dispatch-checkout-payment';
import type { CheckoutPaymentDispatchContext } from '../handlers/checkout-payment-dispatch-context';
import {
  createContext,
  readySharedCartCheckout,
} from './checkout-order-submission.test-support';
import * as loadCheckoutModuleNs from './load-checkout-module';
import { useCheckoutOrderSubmission } from './use-checkout-order-submission';

vi.mock('@/components/payments/oxygen/oxygen-checkout-snapshot', () => ({
  captureOxygenCheckoutSnapshot: vi.fn(),
}));
const executeResumedDirectPaymentMock = vi.fn();
vi.mock('../handlers/direct-payment', () => ({
  executeResumedDirectPayment: (...args: unknown[]) =>
    executeResumedDirectPaymentMock(...args),
}));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
vi.mock('../prepare-checkout-order-submission', () => ({
  prepareCheckoutOrderSubmission: vi.fn(() => ({
    kind: 'ready',
    identity: { checkoutFingerprint: 'fp', items: [] },
  })),
}));
vi.mock('../handlers/handle-shared-redvault-review', () => ({
  handleSharedRedvaultReview: vi.fn().mockResolvedValue(false),
}));
vi.mock('./guard-oxygen-order-submission', () => ({
  guardOxygenOrderSubmission: vi.fn().mockResolvedValue(false),
}));
const submitPreparedCheckoutMock = vi.fn();
vi.mock('../handlers/submit-prepared-checkout', () => ({
  submitPreparedCheckout: (...args: unknown[]) =>
    submitPreparedCheckoutMock(...args),
}));
const prepareSharedCartCheckoutMock = vi.fn();
const reviewedCheckoutItemsMock = vi.fn();
const isDeadlineExpiredMock = vi.fn(() => false);
vi.mock('@/hooks/cart/shared-cart-checkout-client', () => ({
  prepareSharedCartCheckout: (...args: unknown[]) =>
    prepareSharedCartCheckoutMock(...args),
  reviewedCheckoutItems: (...args: unknown[]) =>
    reviewedCheckoutItemsMock(...args),
}));
vi.mock('./build-shared-cart-prepare-input', () => ({
  buildSharedCartPrepareInput: vi.fn(() => ({})),
}));
vi.mock('@/lib/checkout/cart-entitlement-sanitizer', () => ({
  calculateCartItemSubtotal: vi.fn(() => 100),
}));
vi.mock('@/lib/checkout/build-order-items', () => ({
  buildCheckoutOrderItems: vi.fn(() => []),
}));
vi.mock('@/hooks/cart/shared-cart-checkout-deadline', () => ({
  isSharedCartCheckoutDeadlineExpired: () => isDeadlineExpiredMock(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('useCheckoutOrderSubmission chunk-load recovery', () => {
  it('releases the submit lock and shows chunk-load copy when a dynamic import rejects', async () => {
    const context = createContext();
    context.resumed.order = null;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockRejectedValueOnce(
      new loadCheckoutModuleNs.CheckoutChunkLoadError(
        new Error('Failed to fetch dynamically imported module')
      )
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await act(async () => result.current.handlePlaceOrder());

    expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Checkout Failed',
        description:
          'Could not load checkout payment handler. Please check your connection and try again.',
        variant: 'destructive',
      })
    );
  });

  it('sets processing state before awaiting deferred chunks', async () => {
    const context = createContext();
    context.resumed.order = null;
    let resolveGuard!: (value: unknown) => void;
    let observedProcessingDuringLoad = false;
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockImplementationOnce(
      () => {
        observedProcessingDuringLoad =
          vi.mocked(context.processing.setIsProcessing).mock.calls.some(
            ([value]) => value === true
          );
        return new Promise((resolve) => {
          resolveGuard = resolve;
        });
      }
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await act(async () => {
      const pending = result.current.handlePlaceOrder();
      await Promise.resolve();
      await Promise.resolve();
      expect(observedProcessingDuringLoad).toBe(true);
      resolveGuard({ guardOxygenOrderSubmission: async () => true });
      await pending;
    });
  });

  it('does not mask operational errors as chunk-load failures and releases the lock', async () => {
    const context = createContext();
    context.resumed.order = null;
    submitPreparedCheckoutMock.mockRejectedValueOnce(
      new Error('Payment declined by gateway')
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await expect(
      act(async () => result.current.handlePlaceOrder())
    ).rejects.toThrow('Payment declined by gateway');
    expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it('releases processing and lock state if resumed direct-payment chunk load rejects', async () => {
    const context = createContext();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockRejectedValueOnce(
      new loadCheckoutModuleNs.CheckoutChunkLoadError(
        new Error('Failed to fetch resumed chunk')
      )
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await act(async () => result.current.handlePlaceOrder());

    expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
    expect(context.processing.isOrderInFlightRef.current).toBe(false);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Checkout Failed',
        description:
          'Could not load checkout payment handler. Please check your connection and try again.',
        variant: 'destructive',
      })
    );
  });

  it('surfaces friendly CheckoutChunkLoadError copy when payment rail chunk load fails', async () => {
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockRejectedValueOnce(
      new loadCheckoutModuleNs.CheckoutChunkLoadError(
        new Error('Failed to fetch dynamically imported module')
      )
    );

    const dispatchContext = {
      merchant: { id: 'merchant-1', slug: 'ogabassey' },
      order: { id: 'order-1', payment_method: 'bank_transfer' },
      paymentMethod: 'bank_transfer',
      total: 1000,
      paymentAmount: 1000,
      createdOrderNumber: 'ORD-1',
      orderChargeCurrency: 'NGN',
      firstName: 'Ada',
      lastName: 'Buyer',
      customerEmail: 'ada@example.com',
      customerPhone: '08000000000',
      billingAddress: { address: '1 Main', city: 'Lagos', state: 'Lagos' },
      checkoutFingerprint: 'fp',
      checkoutCart: [],
      cart: [],
      orderItems: [],
      setIsProcessing: vi.fn(),
      isOrderInFlightRef: { current: true },
      setPendingCryptoOrder: vi.fn(),
      setShowCryptoSelector: vi.fn(),
      setCryptoPaymentData: vi.fn(),
      capturePaymentStarted: vi.fn(),
      hasPaymentStarted: false,
      setInitializedReference: vi.fn(),
      clearPendingCheckoutOrder: vi.fn(),
      clearCheckoutSession: vi.fn(),
      clearCart: vi.fn(),
      navigate: vi.fn(),
      redirect: vi.fn(),
      payForMeDetails: { name: '', note: '', phone: '' },
    } as unknown as CheckoutPaymentDispatchContext;

    await expect(dispatchCheckoutPayment(dispatchContext)).rejects.toThrow(
      'Could not load checkout payment handler. Please check your connection and try again.'
    );
  });

  it('releases processing state cleanly when resumed direct-payment operation rejects', async () => {
    const context = createContext();
    executeResumedDirectPaymentMock.mockRejectedValueOnce(
      new Error('Gateway declined')
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await expect(
      act(async () => result.current.handlePlaceOrder())
    ).rejects.toThrow('Gateway declined');

    expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
    expect(context.processing.isOrderInFlightRef.current).toBe(false);
  });

  it('captures the Oxygen snapshot before deferred chunks load on fresh orders', async () => {
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockRejectedValueOnce(
      new loadCheckoutModuleNs.CheckoutChunkLoadError(
        new Error('Chunk fetch failed')
      )
    );

    const dispatchContext = {
      merchant: { id: 'merchant-1', slug: 'ogabassey' },
      order: { id: 'order-1', payment_method: 'oxygen' },
      paymentMethod: 'oxygen',
      freshOrder: true,
      checkoutCart: [{ id: 'p1', quantity: 1 }],
      orderItems: [],
      setIsProcessing: vi.fn(),
      isOrderInFlightRef: { current: true },
      navigate: vi.fn(),
    } as unknown as CheckoutPaymentDispatchContext;

    await expect(dispatchCheckoutPayment(dispatchContext)).rejects.toThrow(
      'Could not load checkout payment handler. Please check your connection and try again.'
    );
    expect(captureOxygenCheckoutSnapshot).toHaveBeenCalledOnce();
  });

  it('aborts with expiration notice when review deadline passes while loading submit-prepared-checkout', async () => {
    const context = createContext();
    context.resumed.order = null;
    context.cart.sharedCartRef = { cartId: 'shared-1', version: 1 };
    context.cart.sharedCartSyncStatus = 'synced';
    prepareSharedCartCheckoutMock.mockResolvedValueOnce(
      readySharedCartCheckout(
        {
          cartId: 'shared-1',
          cartVersion: 1,
          generation: 1,
          checkoutSessionId: 'sess-1',
          unavailableCount: 0,
          subtotalMinor: 10000,
          lines: [{ available: true }],
        } as Parameters<typeof readySharedCartCheckout>[0],
        { sessionExpiresAtMonotonicMs: 100, sessionExpiresAtEpochMs: 100 }
      )
    );
    reviewedCheckoutItemsMock.mockReturnValueOnce([]);

    let expired = false;
    isDeadlineExpiredMock.mockImplementation(() => expired);
    const originalLoad = loadCheckoutModuleNs.loadCheckoutModule;
    let resolveSubmitImport!: (mod: unknown) => void;
    vi.spyOn(loadCheckoutModuleNs, 'loadCheckoutModule').mockImplementation(
      (loader) => {
        if (loader.toString().includes('submit-prepared-checkout')) {
          return new Promise((resolve) => {
            resolveSubmitImport = resolve as (mod: unknown) => void;
          }) as never;
        }
        return originalLoad(loader);
      }
    );

    const { result } = renderHook(() => useCheckoutOrderSubmission(context));
    await act(async () => {
      const pending = result.current.handlePlaceOrder();
      await vi.waitFor(() => expect(resolveSubmitImport).toBeTypeOf('function'));
      expired = true;
      resolveSubmitImport({ submitPreparedCheckout: submitPreparedCheckoutMock });
      await pending;
    });

    expect(submitPreparedCheckoutMock).not.toHaveBeenCalled();
    expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Checkout Unavailable',
      description: 'Your checkout review expired. Please review your cart again.',
      variant: 'destructive',
    }));
  });
});
