import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  runBackground: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: (...args: unknown[]) => mocks.connect(...args),
}));

vi.mock('@/lib/payments/oxygen/background-booking-cancellation', () => ({
  runOxygenBookingCancellationBackground: (...args: unknown[]) =>
    mocks.runBackground(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mocks.loggerWarn(...args),
    error: (...args: unknown[]) => mocks.loggerError(...args),
    info: vi.fn(),
  },
}));

import { cancelGuestOxygenBookingAfterOrderCancel } from './cancel-guest-oxygen-booking-after-order-cancel';

const ORDER_ID = '00000000-0000-4000-8000-000000000abc';
const TRACKING_TOKEN = 'tracking-token-abc';

describe('cancelGuestOxygenBookingAfterOrderCancel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips worker construction when the order has no pending Oxygen release', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });

    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ attempted: false });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'guest_order_has_pending_oxygen_release',
      { p_order_id: ORDER_ID, p_tracking_token: TRACKING_TOKEN }
    );
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.runBackground).not.toHaveBeenCalled();
  });

  it('returns cleanly with durable fallback when the probe RPC fails', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'timeout' } });

    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ attempted: false });
    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('runs scoped immediate booking release when a guest Oxygen release is pending', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const worker = { rpc: vi.fn() };
    const provider = { environment: 'production', call: vi.fn() };
    const hosts = new Set(['example.test']);
    mocks.connect.mockReturnValue({
      worker: vi.fn().mockResolvedValue(worker),
      provider,
      partnerReference: 'partner-ref',
      environment: 'production',
      hosts,
    });
    mocks.runBackground.mockResolvedValue({ completed: 1, failed: 0 });

    const before = Date.now();
    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ attempted: true, released: true });
    expect(mocks.runBackground).toHaveBeenCalledTimes(1);
    const [callArgs] = mocks.runBackground.mock.calls[0];
    expect(callArgs.orderId).toBe(ORDER_ID);
    expect(callArgs.environment).toBe('production');
    expect(callArgs.deadlineMs - before).toBeGreaterThanOrEqual(85_000);
  });

  it('records runtime unavailability without throwing so cancellation remains committed', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.connect.mockReturnValue(null);

    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({
      attempted: true,
      released: false,
      reason: 'runtime_unavailable',
    });
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });

  it('captures worker exceptions and leaves the durable queue armed', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.connect.mockReturnValue({
      worker: vi.fn().mockRejectedValue(new Error('worker boom')),
      provider: { environment: 'production' },
      partnerReference: 'partner-ref',
      hosts: new Set(),
    });

    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({
      attempted: true,
      released: false,
      reason: 'release_failed',
    });
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
