import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnectOxygenRuntime = vi.fn();
const mockRunWithOxygenCallBudget = vi.fn(
  async (_budget: unknown, fn: () => Promise<unknown>) => fn()
);

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('./call-budget', () => ({
  runWithOxygenCallBudget: (budget: unknown, fn: () => Promise<unknown>) =>
    mockRunWithOxygenCallBudget(budget, fn),
}));
vi.mock('./runtime-connection', () => ({
  connectOxygenRuntime: () => mockConnectOxygenRuntime(),
}));

import { verifyUnpaidOxygenBookingBeforeCancel } from './verify-unpaid-booking-before-cancel';

const WORKFLOW_ID = '11111111-1111-4111-8111-111111111111';
const BOOKING_REF = '22222222-2222-4222-8222-222222222222';
const PARTNER_REF = 'partner-ref';

function makeRuntime({
  stage = 'booked',
  paymentComplete = false,
  bookingReference = BOOKING_REF as string | undefined,
  paymentResponse,
  precheckResult = { data: { recorded: true }, error: null },
}: {
  stage?: string;
  paymentComplete?: boolean;
  bookingReference?: string;
  paymentResponse?: unknown;
  precheckResult?: {
    data: { recorded?: unknown; reason?: unknown } | null;
    error: { message: string } | null;
  };
} = {}) {
  const workerRpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'oxygen_runtime' && args.p_operation === 'worker_status') {
      return {
        data: {
          workflowId: WORKFLOW_ID,
          stage,
          version: 3,
          environment: 'production',
          executionEnabled: true,
          approvalOtpReady: false,
          checkoutPhone: '08012345678',
          checkoutAddress: {
            state: 'Lagos',
            lga: 'Ikeja',
            city: 'Ikeja',
            street: '1 Test St',
            landmark: '',
            house_number: '',
          },
          pending: null,
          activationEnabled: false,
          settlementEnabled: false,
          state: {
            ...(bookingReference ? { bookingReference } : {}),
            paymentComplete,
          },
        },
        error: null,
      };
    }
    return precheckResult;
  });

  const providerCall = vi.fn(async () => paymentResponse);
  return {
    workerRpc,
    providerCall,
    runtime: {
      worker: async () => ({ rpc: workerRpc }),
      provider: { environment: 'production' as const, call: providerCall },
      partnerReference: PARTNER_REF,
      environment: 'production' as const,
      hosts: new Set(['usebaci.com']),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('verifyUnpaidOxygenBookingBeforeCancel', () => {
  it('fails closed with 503 when Oxygen runtime is unavailable', async () => {
    mockConnectOxygenRuntime.mockReturnValue(null);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 503,
      code: 'oxygen_payment_check_failed',
    });
  });

  it('allows cancellation when Oxygen confirms the booking split payment is unpaid', async () => {
    const setup = makeRuntime({
      stage: 'booked',
      paymentResponse: {
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toEqual({ allowed: true });
    expect(setup.providerCall).toHaveBeenCalledExactlyOnceWith('payment', {
      loan_reference: BOOKING_REF,
    });
    expect(setup.workerRpc).toHaveBeenCalledWith(
      'oxygen_booking_cancellation_background',
      {
        p_operation: 'record_precheck',
        p_partner: PARTNER_REF,
        p_environment: 'production',
        p_payload: {
          workflowId: WORKFLOW_ID,
          workflowVersion: 3,
          bookingReference: BOOKING_REF,
          observedAt: expect.any(String),
        },
      }
    );
    expect(mockRunWithOxygenCallBudget).toHaveBeenCalledWith(
      expect.objectContaining({
        deadlineMs: expect.any(Number),
        signal: expect.any(AbortSignal),
      }),
      expect.any(Function)
    );
  });

  it('rejects cancellation with 409 and records paid booking reconciliation when Oxygen reports split payment completed', async () => {
    const setup = makeRuntime({
      stage: 'approval_required',
      paymentResponse: {
        split_payment: { completed: true },
        repayment_setup: { completed: false },
      },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 409,
      code: 'order_not_cancellable',
    });
    expect(setup.workerRpc).toHaveBeenCalledWith(
      'oxygen_booking_cancellation_background',
      {
        p_operation: 'flag_paid_booking',
        p_partner: PARTNER_REF,
        p_environment: 'production',
        p_payload: {
          workflowId: WORKFLOW_ID,
          setupComplete: false,
          bookingReference: BOOKING_REF,
        },
      }
    );
  });

  it('fails closed with 503 when the provider payment lookup throws', async () => {
    const setup = makeRuntime({ stage: 'booked' });
    setup.providerCall.mockRejectedValueOnce(new Error('timeout'));
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 503,
      code: 'oxygen_payment_check_failed',
    });
  });

  it('returns 409 without calling Oxygen when local state already recorded paymentComplete', async () => {
    const setup = makeRuntime({ stage: 'booked', paymentComplete: true });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 409,
      code: 'order_not_cancellable',
    });
    expect(setup.providerCall).not.toHaveBeenCalled();
  });

  it('returns 409 conflict when record_precheck reports recorded=false without an RPC error', async () => {
    const setup = makeRuntime({
      stage: 'booked',
      paymentResponse: {
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      },
      precheckResult: { data: { recorded: false }, error: null },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 409,
      code: 'order_not_cancellable',
    });
  });

  it('fails closed with 503 when the record_precheck RPC returns an error', async () => {
    const setup = makeRuntime({
      stage: 'booked',
      paymentResponse: {
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      },
      precheckResult: { data: null, error: { message: 'db timeout' } },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 503,
      code: 'oxygen_payment_check_failed',
    });
  });

  it('fails closed with 503 when record_precheck returns an ambiguous non-boolean response', async () => {
    const setup = makeRuntime({
      stage: 'booked',
      paymentResponse: {
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      },
      precheckResult: { data: {}, error: null },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 503,
      code: 'oxygen_payment_check_failed',
    });
  });

  it('fails closed with 503 when record_precheck rejects an already-expired observation', async () => {
    const setup = makeRuntime({
      stage: 'booked',
      paymentResponse: {
        split_payment: { completed: false },
        repayment_setup: { completed: false },
      },
      precheckResult: {
        data: { recorded: false, reason: 'expired' },
        error: null,
      },
    });
    mockConnectOxygenRuntime.mockReturnValue(setup.runtime);

    const res = await verifyUnpaidOxygenBookingBeforeCancel(WORKFLOW_ID);

    expect(res).toMatchObject({
      allowed: false,
      status: 503,
      code: 'oxygen_payment_check_failed',
    });
  });
});
