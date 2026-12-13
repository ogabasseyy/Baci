import { describe, expect, it, vi } from 'vitest';
import { runOxygenBookingCancellationBackground } from './background-booking-cancellation';
import { getOxygenCallBudget } from './call-budget';
import { OxygenProviderFailure } from './provider';
import { oxygenDiagnostic } from './provider-diagnostic';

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

describe('runOxygenBookingCancellationBackground', () => {
  it('claims a pending post-cancel booking release and completes it cleanly', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce(
        result({ workflowId, orderId, commandId, version: 4, status: 'queued' })
      )
      .mockResolvedValueOnce(result({ context }))
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result(null));

    const call = vi
      .fn()
      .mockResolvedValueOnce({
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      })
      .mockResolvedValueOnce({
        message: 'Loan cancelled successfully',
      });

    const summary = await runOxygenBookingCancellationBackground({
      worker: { rpc },
      provider: { call },
      partner: 'partner',
      environment: 'staging',
      hosts: new Set(),
      deadlineMs: Date.now() + 120_000,
    });

    expect(summary).toEqual({ completed: 1, failed: 0 });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenNthCalledWith(1, 'payment', {
      loan_reference: bookingReference,
    });
    expect(call).toHaveBeenNthCalledWith(2, 'cancel', {
      loan_reference: bookingReference,
    });
    expect(rpc).toHaveBeenCalledWith(
      'oxygen_runtime',
      expect.objectContaining({
        p_operation: 'finish',
        p_id: commandId,
        p_payload: expect.objectContaining({
          commandId,
          outcome: 'succeeded',
          stage: 'plan_required',
        }),
      })
    );
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'finish',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        outcome: 'completed',
      },
    });
  });

  it('records failed provider release as retryable without marking completed', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce(
        result({ workflowId, orderId, commandId, version: 4, status: 'queued' })
      )
      .mockResolvedValueOnce(result({ context }))
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result(null));

    const call = vi
      .fn()
      .mockRejectedValueOnce(
        new OxygenProviderFailure(
          'not_sent',
          undefined,
          oxygenDiagnostic('payment', 'http', 'not_sent', Date.now())
        )
      );

    const summary = await runOxygenBookingCancellationBackground({
      worker: { rpc },
      provider: { call },
      partner: 'partner',
      environment: 'staging',
      hosts: new Set(),
      deadlineMs: Date.now() + 120_000,
    });

    expect(summary).toEqual({ completed: 0, failed: 1 });
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'finish',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        outcome: 'failed',
        reconciliationRequired: false,
        error: 'Oxygen request could not be confirmed',
      },
    });
  });

  it('scopes claim to a specific orderId with a single iteration when requested', async () => {
    const rpc = vi.fn().mockResolvedValueOnce(result(null));
    const call = vi.fn();

    const summary = await runOxygenBookingCancellationBackground({
      worker: { rpc },
      provider: { call },
      partner: 'partner',
      environment: 'production',
      hosts: new Set(),
      deadlineMs: Date.now() + 90_000,
      orderId,
    });

    expect(summary).toEqual({ completed: 0, failed: 0 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'oxygen_booking_cancellation_background',
      {
        p_operation: 'claim',
        p_partner: 'partner',
        p_environment: 'production',
        p_payload: { orderId },
      }
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('reserves bounded completion time when provider cancellation succeeds right at deadlineMs', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const deadlineMs = Date.now() + 50_000;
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

      const call = vi
        .fn()
        .mockResolvedValueOnce({
          split_payment: { completed: false },
          repayment_setup: { completed: false },
        })
        .mockImplementationOnce(async () => {
          vi.advanceTimersByTime(50_000);
          return { message: 'Loan cancelled successfully' };
        });

      const summary = await runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs,
      });

      expect(summary).toEqual({ completed: 1, failed: 0 });
      expect(rpc).toHaveBeenCalledWith(
        'oxygen_runtime',
        expect.objectContaining({
          p_operation: 'finish',
          p_id: commandId,
          p_payload: expect.objectContaining({
            commandId,
            outcome: 'succeeded',
            stage: 'plan_required',
          }),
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
            outcome: 'completed',
          },
        }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists funded bookings as reconciliation_required and indeterminate instead of leaving the job retryable', async () => {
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
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result(null));

    const call = vi.fn().mockResolvedValueOnce({
      split_payment: { completed: true },
      repayment_setup: { completed: false },
    });

    const summary = await runOxygenBookingCancellationBackground({
      worker: { rpc },
      provider: { call },
      partner: 'partner',
      environment: 'staging',
      hosts: new Set(),
      deadlineMs: Date.now() + 90_000,
    });

    expect(summary).toEqual({ completed: 0, failed: 1 });
    expect(call).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      'oxygen_finish_failure',
      expect.objectContaining({
        p_command_id: commandId,
        p_outcome: 'indeterminate',
        p_stage: 'reconciliation_required',
      })
    );
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'flag_paid_booking',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        setupComplete: false,
      },
    });
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'finish',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        outcome: 'failed',
        reconciliationRequired: true,
        funded: true,
        setupComplete: false,
        error: 'Paid booking requires reconciliation',
      },
    });
  });

  it('still queues flag_paid_booking and terminal failed status when recordOxygenFailure rejects on a funded booking', async () => {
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
      .mockRejectedValueOnce(new Error('oxygen_finish_failure unavailable'))
      .mockResolvedValueOnce(result({ recorded: true }))
      .mockResolvedValueOnce(result({ recorded: true }));

    const call = vi.fn().mockResolvedValueOnce({
      split_payment: { completed: true },
      repayment_setup: { completed: true },
    });

    await expect(
      runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs: Date.now() + 90_000,
      })
    ).rejects.toThrow('Provider result requires reconciliation');

    expect(rpc).toHaveBeenCalledWith(
      'oxygen_finish_failure',
      expect.objectContaining({
        p_command_id: commandId,
        p_outcome: 'indeterminate',
        p_stage: 'reconciliation_required',
      })
    );
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'flag_paid_booking',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        setupComplete: true,
      },
    });
    expect(rpc).toHaveBeenCalledWith('oxygen_booking_cancellation_background', {
      p_operation: 'finish',
      p_partner: 'partner',
      p_environment: 'staging',
      p_payload: {
        workflowId,
        outcome: 'failed',
        reconciliationRequired: true,
        funded: true,
        setupComplete: true,
        error: 'Paid booking requires reconciliation',
      },
    });
  });

  it('runs flag_paid_booking independently when recordOxygenFailure stalls through cleanup grace', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const deadlineMs = Date.now() + 90_000;
      let flagCalledBeforeFailureTimeout = false;
      const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (
          fn === 'oxygen_booking_cancellation_background' &&
          args.p_operation === 'claim'
        ) {
          return result({
            workflowId,
            orderId,
            commandId,
            version: 4,
            status: 'queued',
          });
        }
        if (fn === 'oxygen_runtime' && args.p_operation === 'claim') {
          return result({ context });
        }
        if (fn === 'oxygen_finish_failure') {
          return new Promise<never>(() => {});
        }
        if (
          fn === 'oxygen_booking_cancellation_background' &&
          args.p_operation === 'flag_paid_booking'
        ) {
          flagCalledBeforeFailureTimeout = true;
          return result({ recorded: true });
        }
        return result({ recorded: true });
      });

      const call = vi.fn().mockResolvedValueOnce({
        split_payment: { completed: true },
        repayment_setup: { completed: true },
      });

      const thrownPromise = runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs,
      }).catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(90_000);
      const thrown = await thrownPromise;
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe(
        'Oxygen booking cancellation deadline exceeded'
      );

      expect(flagCalledBeforeFailureTimeout).toBe(true);
      expect(rpc).toHaveBeenCalledWith(
        'oxygen_booking_cancellation_background',
        {
          p_operation: 'flag_paid_booking',
          p_partner: 'partner',
          p_environment: 'staging',
          p_payload: {
            workflowId,
            setupComplete: true,
          },
        }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('propagates budget deadlineMs and AbortSignal via AsyncLocalStorage while keeping 2-arg provider.call', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      const deadlineMs = Date.now() + 60_000;
      const seenBudgets: Array<{ deadlineMs?: number; aborted?: boolean }> = [];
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

      const call = vi.fn().mockImplementation(async (op: string) => {
        const budget = getOxygenCallBudget();
        seenBudgets.push({
          deadlineMs: budget?.deadlineMs,
          aborted: budget?.signal?.aborted,
        });
        if (op === 'payment') {
          return {
            split_payment: { completed: false },
            repayment_setup: { completed: false },
          };
        }
        return { message: 'Loan cancelled successfully' };
      });

      const summary = await runOxygenBookingCancellationBackground({
        worker: { rpc },
        provider: { call },
        partner: 'partner',
        environment: 'staging',
        hosts: new Set(),
        deadlineMs,
      });

      expect(summary).toEqual({ completed: 1, failed: 0 });
      expect(seenBudgets).toEqual([
        { deadlineMs, aborted: false },
        { deadlineMs, aborted: false },
      ]);
      expect(call.mock.calls[0]).toHaveLength(2);
      expect(call.mock.calls[1]).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
