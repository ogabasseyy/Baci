import 'server-only';
import { z } from 'zod';
import type { OxygenProviderState } from '@/schemas/oxygen-runtime';
import type { OxygenProvider } from './provider';

export class OxygenPaidBookingRequiresReconciliationError extends Error {
  constructor(public readonly setupCompleted = false) {
    super('Paid booking requires reconciliation');
    this.name = 'OxygenPaidBookingRequiresReconciliationError';
  }
}

export async function cancelOxygenBooking(
  s: OxygenProviderState,
  loan: () => { loan_reference: string },
  p: Pick<OxygenProvider, 'call'>
): Promise<void> {
  // Reconcile first: never cancel/rebook an already funded booking.
  const response = z
    .object({
      split_payment: z.object({ completed: z.boolean() }),
      repayment_setup: z.object({ completed: z.boolean() }),
    })
    .parse(await p.call('payment', loan()));
  if (response.split_payment.completed) {
    throw new OxygenPaidBookingRequiresReconciliationError(
      response.repayment_setup.completed
    );
  }
  const cancel = z
    .object({ message: z.literal('Loan cancelled successfully') })
    .parse(await p.call('cancel', loan()));
  if (!/cancel/i.test(cancel.message)) {
    throw new Error('Cancellation unconfirmed');
  }
  for (const key of [
    'bookingReference',
    'booking',
    'activityToken',
    'schedule',
    'quotedCharges',
    'paymentUrl',
    'setupUrl',
    'paymentComplete',
    'setupComplete',
  ] as const) {
    delete s[key];
  }
}
