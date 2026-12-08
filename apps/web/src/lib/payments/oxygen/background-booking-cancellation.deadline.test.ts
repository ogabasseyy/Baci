import { describe, expect, it, vi } from 'vitest';
import { runOxygenBookingCancellationBackground } from './background-booking-cancellation';

const workflowId = '70000000-0000-4000-8000-000000000011';
const orderId = '70000000-0000-4000-8000-000000000012';
const commandId = '70000000-0000-4000-8000-000000000013';
const bookingReference = '70000000-0000-4000-8000-000000000014';
const applicationReference = '70000000-0000-4000-8000-000000000015';

const context = {
  workflowId,
  orderId,
  stage: 'booked',
  version: 4,
  environment: 'staging',
  partnerReference: 'partner',
  merchantReference: null,
  productAmount: 198000,
  orderPhone: '08012345678',
  productName: 'Order ORD-100',
  address: 'Test street',
  state: {
    applicationReference,
    validated: true,
    eligible: true,
    kyc: {
      bvn_status: 'DONE',
      nin_status: 'DONE',
      bank_status: 'DONE',
      phone_status: 'DONE',
      selfie_status: 'DONE',
      address_status: 'NOT_DONE',
    },
    bookingReference,
    booking: {
      loan_reference: bookingReference,
      product_amount: 198000,
      loan_amount: 148500,
      equity_percentage: 25,
      equity_amount: 49500,
      loan_tenure: 3,
      status: 'BOOKED',
    },
  },
};

const result = (data: unknown) => ({ data, error: null });

describe('runOxygenBookingCancellationBackground deadline bounds', () => {
  it('aborts a hanging provider call when the deadline expires and stops further claims', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const rpc = vi
        .fn()
        .mockResolvedValueOnce(
          result({
            workflowId,
            orderId,
            commandId,
            version: 4,
            status: 'queued',
          })
        )
        .mockResolvedValueOnce(result({ context }))
        .mockResolvedValueOnce(result({ recorded: true }))
        .mockResolvedValueOnce(result({ recorded: true }))
        .mockResolvedValueOnce(result(null));

      const call = vi.fn().mockImplementation(
        () =>
          new Promise(() => {
            // Simulate a stalled upstream request that never settles on its own.
          })
      );

      const pendingSummary = runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs: Date.now() + 50_000,
      });

      await vi.advanceTimersByTimeAsync(50_001);
      const summary = await pendingSummary;

      expect(summary).toEqual({ completed: 0, failed: 1 });
      expect(rpc).toHaveBeenCalledWith(
        'oxygen_booking_cancellation_background',
        expect.objectContaining({
          p_operation: 'finish',
          p_payload: expect.objectContaining({
            workflowId,
            outcome: 'failed',
            reconciliationRequired: false,
            error: 'Oxygen booking cancellation deadline exceeded',
          }),
        })
      );
      const claimCalls = rpc.mock.calls.filter(
        ([fn, args]) =>
          fn === 'oxygen_booking_cancellation_background' &&
          args?.p_operation === 'claim'
      );
      expect(claimCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts a hanging finish RPC when the deadline expires so callback headroom is never consumed', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const rpc = vi
        .fn()
        .mockResolvedValueOnce(
          result({
            workflowId,
            orderId,
            commandId,
            version: 4,
            status: 'queued',
          })
        )
        .mockResolvedValueOnce(result({ context }))
        .mockImplementationOnce(
          () =>
            new Promise(() => {
              // Simulate a stalled finish RPC after provider cancel_booking succeeded.
            })
        );

      const call = vi
        .fn()
        .mockResolvedValueOnce({
          split_payment: { completed: false },
          repayment_setup: { completed: false },
        })
        .mockResolvedValueOnce({
          message: 'Loan cancelled successfully',
        });

      const pendingSummary = runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs: Date.now() + 50_000,
      });

      const assertion = expect(pendingSummary).rejects.toThrow(
        'Oxygen booking cancellation deadline exceeded'
      );
      await vi.advanceTimersByTimeAsync(50_001);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers a timed-out claim RPC to indeterminate and exhausts the job when runtime transition confirms', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const rpc = vi
        .fn()
        .mockResolvedValueOnce(
          result({
            workflowId,
            orderId,
            commandId,
            version: 4,
            status: 'queued',
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise(() => {
              // Simulate a committed claim RPC whose response arrives past deadlineMs.
            })
        )
        .mockResolvedValueOnce(result({ recorded: true }))
        .mockResolvedValueOnce(result({ recorded: true }));

      const call = vi.fn();

      const pendingSummary = runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs: Date.now() + 50_000,
      });

      await vi.advanceTimersByTimeAsync(50_001);
      const summary = await pendingSummary;

      expect(summary).toEqual({ completed: 0, failed: 1 });
      expect(call).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith(
        'oxygen_finish_failure',
        expect.objectContaining({
          p_command_id: commandId,
          p_outcome: 'indeterminate',
          p_stage: 'reconciliation_required',
        })
      );
      expect(rpc).toHaveBeenCalledWith(
        'oxygen_booking_cancellation_background',
        {
          p_operation: 'finish',
          p_partner: 'partner',
          p_environment: 'staging',
          p_payload: {
            workflowId,
            outcome: 'failed',
            reconciliationRequired: true,
            error: 'Oxygen booking cancellation deadline exceeded',
          },
        }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the job retryable when pre-execution claim fails without an executing command', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce(
        result({
          workflowId,
          orderId,
          commandId,
          version: 4,
          status: 'queued',
        })
      )
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Order unavailable' },
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Command is not executing' },
      })
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result(null));

    const call = vi.fn();

    const summary = await runOxygenBookingCancellationBackground({
      worker: { rpc },
      provider: { call },
      partner: 'partner',
      environment: 'staging',
      hosts: new Set(),
      deadlineMs: Date.now() + 90_000,
    });

    expect(summary).toEqual({ completed: 0, failed: 1 });
    expect(call).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'finish',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        outcome: 'failed',
        reconciliationRequired: false,
        error: 'Workflow unavailable',
      },
    });
  });
});
