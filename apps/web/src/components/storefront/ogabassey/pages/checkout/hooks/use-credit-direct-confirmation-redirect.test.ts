import { renderHook } from '@testing-library/react';
import type { useRouter } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureBnplPaymentCompleted } from '../capture-bnpl-payment-completed';
import { clearCheckoutIdempotencyKey } from '../checkout-idempotency';
import { clearCreditDirectPopupMarker } from '../credit-direct-popup-return';
import { CHECKOUT_PENDING_ORDER_STORAGE_KEY } from '../pending-checkout-order';
import { useCreditDirectConfirmationRedirect } from './use-credit-direct-confirmation-redirect';
import { readPendingHandoffEntries } from '@/lib/privacy/pending-handoff.test-support';

vi.mock('../capture-bnpl-payment-completed', () => ({
  captureBnplPaymentCompleted: vi.fn(),
}));

vi.mock('../checkout-idempotency', () => ({
  clearCheckoutIdempotencyKey: vi.fn(),
}));

vi.mock('../credit-direct-popup-return', () => ({
  clearCreditDirectPopupMarker: vi.fn(),
}));

function router() {
  return { push: vi.fn() } as unknown as ReturnType<typeof useRouter>;
}

function options(overrides = {}) {
  return {
    phase: 'confirmed' as const,
    marker: {
      source: 'popup' as const,
      transactionId: 'txn-1',
      storedAt: '2026-09-21T00:00:00.000Z',
    },
    orderId: 'order-1',
    trackingToken: 'track-1',
    lookupEmail: null,
    orderSuccessBasePath: '/test-store/order-success',
    merchantSlug: 'test-store',
    router: router(),
    ...overrides,
  };
}

describe('useCreditDirectConfirmationRedirect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('captures, cleans up, and navigates on confirmation', () => {
    const push = vi.fn();
    const clearCart = vi.fn();
    window.sessionStorage.setItem(
      CHECKOUT_PENDING_ORDER_STORAGE_KEY,
      JSON.stringify({ orderId: 'order-1', checkoutFingerprint: 'fp-1' })
    );
    window.sessionStorage.setItem('checkout-form', '{}');

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
          clearCart,
          confirmedTotal: 21500,
          confirmedCurrency: 'NGN',
        })
      )
    );

    expect(captureBnplPaymentCompleted).toHaveBeenCalledWith({
      orderId: 'order-1',
      paymentMethod: 'credit_direct',
      reference: 'txn-1',
      value: 21500,
      currency: 'NGN',
    });
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(
      window.sessionStorage.getItem(CHECKOUT_PENDING_ORDER_STORAGE_KEY)
    ).toBeNull();
    expect(window.sessionStorage.getItem('checkout-form')).toBeNull();
    // Scoped to the originating checkout fingerprint from the handoff.
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledWith('fp-1');
    expect(clearCreditDirectPopupMarker).toHaveBeenCalledWith('order-1');
    expect(push).toHaveBeenCalledWith(
      '/test-store/order-success?orderId=order-1&reference=txn-1&type=credit_direct'
    );
    expect(readPendingHandoffEntries()).toEqual([['trackingToken', 'track-1']]);
  });

  it('passes the lookup email when no tracking token exists', () => {
    const push = vi.fn();

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
          trackingToken: null,
          lookupEmail: 'guest@example.com',
        })
      )
    );

    expect(push).toHaveBeenCalledWith(
      '/test-store/order-success?orderId=order-1&reference=txn-1&type=credit_direct'
    );
    expect(readPendingHandoffEntries()).toEqual([
      ['email', 'guest@example.com'],
    ]);
  });

  it('does nothing before the confirmed phase', () => {
    const push = vi.fn();

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          phase: 'verifying',
          router: { push } as unknown as ReturnType<typeof useRouter>,
        })
      )
    );

    expect(captureBnplPaymentCompleted).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('skips the idempotency clear when the handoff names another checkout', () => {
    const push = vi.fn();
    // A newer checkout overwrote the pending handoff while confirmation
    // was polling: its recovery key must survive this order's cleanup.
    window.sessionStorage.setItem(
      CHECKOUT_PENDING_ORDER_STORAGE_KEY,
      JSON.stringify({ orderId: 'order-2', checkoutFingerprint: 'fp-2' })
    );

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
        })
      )
    );

    expect(push).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).not.toHaveBeenCalled();
  });

  it('falls back to the legacy clear when the handoff is gone', () => {
    const push = vi.fn();

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
        })
      )
    );

    // No newer checkout could own the slot without leaving its own
    // snapshot, so the unconditional clear stands.
    expect(push).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledWith();
  });

  it('falls back to the legacy clear when the handoff names this order without a fingerprint', () => {
    const push = vi.fn();
    window.sessionStorage.setItem(
      CHECKOUT_PENDING_ORDER_STORAGE_KEY,
      JSON.stringify({ orderId: 'order-1' })
    );

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
        })
      )
    );

    expect(push).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(clearCheckoutIdempotencyKey).toHaveBeenCalledWith();
  });

  it('runs the cleanup exactly once per order and transaction', () => {
    const push = vi.fn();
    const { rerender } = renderHook(
      ({ phase }: { phase: 'verifying' | 'confirmed' }) =>
        useCreditDirectConfirmationRedirect(
          options({
            phase,
            router: { push } as unknown as ReturnType<typeof useRouter>,
          })
        ),
      { initialProps: { phase: 'confirmed' as const } }
    );

    rerender({ phase: 'confirmed' });

    expect(captureBnplPaymentCompleted).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('suppresses web completion and forwards attribution=native on native handoff', () => {
    const push = vi.fn();
    window.history.replaceState(
      {},
      '',
      '/test-store/checkout/bnpl?orderId=order-1&attribution=native'
    );

    renderHook(() =>
      useCreditDirectConfirmationRedirect(
        options({
          router: { push } as unknown as ReturnType<typeof useRouter>,
        })
      )
    );

    expect(captureBnplPaymentCompleted).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith(
      '/test-store/order-success?orderId=order-1&reference=txn-1&type=credit_direct&attribution=native'
    );
  });
});
