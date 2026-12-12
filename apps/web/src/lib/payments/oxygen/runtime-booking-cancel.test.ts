import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { OxygenProviderState } from '@/schemas/oxygen-runtime';
import {
  cancelOxygenBooking,
  OxygenPaidBookingRequiresReconciliationError,
} from './runtime-booking-cancel';

describe('cancelOxygenBooking', () => {
  it('clears booking fields when Oxygen confirms unpaid status and cancels the loan', async () => {
    const state: OxygenProviderState = {
      applicationReference: 'app-1',
      bookingReference: 'loan-1',
      paymentUrl: 'https://pay.test',
      paymentComplete: false,
    };
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      })
      .mockResolvedValueOnce({ message: 'Loan cancelled successfully' });

    await cancelOxygenBooking(state, () => ({ loan_reference: 'loan-1' }), {
      call,
    });

    expect(state.bookingReference).toBeUndefined();
    expect(state.paymentUrl).toBeUndefined();
    expect(state.applicationReference).toBe('app-1');
  });

  it('throws OxygenPaidBookingRequiresReconciliationError when payment is already completed', async () => {
    const state: OxygenProviderState = { bookingReference: 'loan-1' };
    const call = vi.fn().mockResolvedValueOnce({
      split_payment: { completed: true },
      repayment_setup: { completed: true },
    });

    const err = await cancelOxygenBooking(
      state,
      () => ({ loan_reference: 'loan-1' }),
      { call }
    ).catch((e) => e);

    expect(err).toBeInstanceOf(OxygenPaidBookingRequiresReconciliationError);
    expect(
      (err as OxygenPaidBookingRequiresReconciliationError).setupCompleted
    ).toBe(true);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
