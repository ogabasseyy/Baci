import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/hooks/use-toast';
import { createContext } from './checkout-order-submission.test-support';
import { useCheckoutOrderSubmission } from './use-checkout-order-submission';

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
vi.mock('../handlers/submit-prepared-checkout', () => ({
  submitPreparedCheckout: vi
    .fn()
    .mockRejectedValue(new Error('Failed to fetch dynamically imported module')),
}));
vi.mock('../handlers/direct-payment', () => ({
  executeResumedDirectPayment: vi
    .fn()
    .mockRejectedValue(new Error('Failed to fetch resumed chunk')),
}));

afterEach(() => vi.clearAllMocks());

describe('useCheckoutOrderSubmission chunk-load recovery', () => {
  it('releases the submit lock and notifies the shopper if post-fence submission fails', async () => {
    const context = createContext();
    context.resumed.order = null;
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { result } = renderHook(() => useCheckoutOrderSubmission(context));
      await act(async () => result.current.handlePlaceOrder());

      expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Checkout Failed',
          variant: 'destructive',
        })
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it('releases processing and lock state if resumed direct payment rejects', async () => {
    const context = createContext();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { result } = renderHook(() => useCheckoutOrderSubmission(context));
      await act(async () => result.current.handlePlaceOrder());

      expect(context.processing.releaseSubmission).toHaveBeenCalledOnce();
      expect(context.processing.isOrderInFlightRef.current).toBe(false);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Checkout Failed',
          variant: 'destructive',
        })
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});
