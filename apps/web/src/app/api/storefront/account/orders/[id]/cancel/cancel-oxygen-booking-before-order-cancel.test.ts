import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelOxygenBookingBeforeOrderCancel } from './cancel-oxygen-booking-before-order-cancel';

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

describe('cancelOxygenBookingBeforeOrderCancel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connectOxygenRuntime.mockReturnValue({
      worker: vi.fn(),
      provider: {},
      partnerReference: 'partner-1',
      hosts: new Set(['oxygen.example']),
    });
  });

  it('fails closed with 503 when workflow lookup errors', async () => {
    const res = await cancelOxygenBookingBeforeOrderCancel(
      makeSupabase({ data: null, error: { message: 'db down' } }) as never,
      'order-1'
    );
    expect(res).toMatchObject({
      ok: false,
      status: 503,
      code: 'order_lookup_failed',
    });
  });

  it('returns ok immediately when no workflow or a pre-booking stage exists', async () => {
    await expect(
      cancelOxygenBookingBeforeOrderCancel(
        makeSupabase({ data: null, error: null }) as never,
        'order-1'
      )
    ).resolves.toEqual({ ok: true });

    await expect(
      cancelOxygenBookingBeforeOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'eligibility_required', version: 2 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toEqual({ ok: true });

    expect(mocks.performOxygenAction).not.toHaveBeenCalled();
  });

  it('invokes cancel_booking for booked or approval_required Oxygen orders', async () => {
    mocks.performOxygenAction.mockResolvedValue({ stage: 'plan_required' });
    const supabase = makeSupabase({
      data: { id: 'wf-1', stage: 'booked', version: 3 },
      error: null,
    });

    await expect(
      cancelOxygenBookingBeforeOrderCancel(supabase as never, 'order-1')
    ).resolves.toEqual({ ok: true });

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

  it('fails closed with 409 if runtime is unavailable or cancel_booking throws', async () => {
    mocks.connectOxygenRuntime.mockReturnValue(null);
    await expect(
      cancelOxygenBookingBeforeOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'approval_required', version: 4 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toMatchObject({
      ok: false,
      status: 409,
      code: 'order_not_cancellable',
    });

    mocks.connectOxygenRuntime.mockReturnValue({
      worker: vi.fn(),
      provider: {},
      partnerReference: 'partner-1',
      hosts: new Set(),
    });
    mocks.performOxygenAction.mockRejectedValue(
      new Error('Paid booking requires reconciliation')
    );
    await expect(
      cancelOxygenBookingBeforeOrderCancel(
        makeSupabase({
          data: { id: 'wf-1', stage: 'booked', version: 4 },
          error: null,
        }) as never,
        'order-1'
      )
    ).resolves.toMatchObject({
      ok: false,
      status: 409,
      code: 'order_not_cancellable',
    });
  });
});
