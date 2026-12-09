import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelOxygenBookingAfterOrderCancel } from './cancel-oxygen-booking-after-order-cancel';

const mocks = vi.hoisted(() => ({
  connectOxygenRuntime: vi.fn(),
  performOxygenAction: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: mocks.warn, error: mocks.error, info: vi.fn() },
}));
vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: mocks.connectOxygenRuntime,
}));
vi.mock('@/lib/payments/oxygen/runtime-service', () => ({
  performOxygenAction: mocks.performOxygenAction,
}));

function makeSupabase(result: { data: unknown; error: unknown }) {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue(result),
        })),
      })),
    })),
  };
}

describe('cancelOxygenBookingAfterOrderCancel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connectOxygenRuntime.mockReturnValue({
      worker: vi.fn(),
      provider: {},
      partnerReference: 'partner-1',
      hosts: new Set(['oxygen.example']),
    });
  });

  it('returns lookup_failed without throwing when workflow lookup errors', async () => {
    const res = await cancelOxygenBookingAfterOrderCancel(
      makeSupabase({ data: null, error: { message: 'db down' } }) as never,
      'order-1'
    );
    expect(res).toEqual({ released: false, reason: 'lookup_failed' });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.performOxygenAction).not.toHaveBeenCalled();
  });

  it('returns released immediately when no workflow or a pre-booking stage exists', async () => {
    await expect(
      cancelOxygenBookingAfterOrderCancel(
        makeSupabase({ data: null, error: null }) as never,
        'order-1'
      )
    ).resolves.toEqual({ released: true });

    await expect(
      cancelOxygenBookingAfterOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'eligibility_required', version: 2 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toEqual({ released: true });

    expect(mocks.performOxygenAction).not.toHaveBeenCalled();
  });

  it('invokes cancel_booking for booked or approval_required Oxygen orders', async () => {
    mocks.performOxygenAction.mockResolvedValue({ stage: 'plan_required' });
    const supabase = makeSupabase({
      data: { id: 'wf-1', stage: 'booked', version: 3 },
      error: null,
    });

    await expect(
      cancelOxygenBookingAfterOrderCancel(supabase as never, 'order-1')
    ).resolves.toEqual({ released: true });

    expect(mocks.performOxygenAction).toHaveBeenCalledWith(
      supabase,
      expect.any(Function),
      expect.any(Object),
      'partner-1',
      expect.any(Set),
      expect.objectContaining({
        workflowId: 'wf-1',
        version: 3,
        command: { action: 'cancel_booking' },
      })
    );
  });

  it('logs and reports reconciliation reason if runtime is unavailable or cancel_booking throws', async () => {
    mocks.connectOxygenRuntime.mockReturnValue(null);
    await expect(
      cancelOxygenBookingAfterOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'approval_required', version: 4 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toEqual({ released: false, reason: 'runtime_unavailable' });

    const workerRpc = vi
      .fn()
      .mockResolvedValue({ data: { recorded: true }, error: null });
    mocks.connectOxygenRuntime.mockReturnValue({
      worker: vi.fn().mockResolvedValue({ rpc: workerRpc }),
      provider: {},
      partnerReference: 'partner-1',
      environment: 'staging',
      hosts: new Set(),
    });
    mocks.performOxygenAction.mockRejectedValue(
      new Error('Paid booking requires reconciliation')
    );
    await expect(
      cancelOxygenBookingAfterOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'booked', version: 4 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toEqual({ released: false, reason: 'cancel_booking_failed' });
    expect(workerRpc).toHaveBeenCalledWith(
      'oxygen_booking_cancellation_background',
      {
        p_operation: 'record_failure',
        p_partner: 'partner-1',
        p_environment: 'staging',
        p_payload: {
          workflowId: 'wf-1',
          error: 'Paid booking requires reconciliation',
        },
      }
    );
    expect(mocks.error).toHaveBeenCalledTimes(2);
  });
});
