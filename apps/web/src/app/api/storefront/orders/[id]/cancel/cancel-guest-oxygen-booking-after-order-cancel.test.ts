import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  connect: vi.fn(),
  runBackground: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('next/server', () => ({
  after: (...args: unknown[]) => mocks.after(...args),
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

  it('skips worker execution inside after() when the order has no pending Oxygen release', async () => {
    let scheduledCallback: (() => Promise<void>) | undefined;
    mocks.after.mockImplementation((cb: () => Promise<void>) => {
      scheduledCallback = cb;
    });
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });

    const result = cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ scheduled: true });
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();

    await scheduledCallback?.();
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'guest_order_has_pending_oxygen_release',
      { p_order_id: ORDER_ID, p_tracking_token: TRACKING_TOKEN }
    );
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.runBackground).not.toHaveBeenCalled();
  });

  it('logs a warning inside after() with durable fallback when the probe RPC fails', async () => {
    let scheduledCallback: (() => Promise<void>) | undefined;
    mocks.after.mockImplementation((cb: () => Promise<void>) => {
      scheduledCallback = cb;
    });
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'timeout' } });

    const result = cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ scheduled: true });
    expect(mocks.after).toHaveBeenCalledTimes(1);

    await scheduledCallback?.();
    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('schedules post-response release via after() without blocking caller return', async () => {
    let scheduledCallback: (() => Promise<void>) | undefined;
    mocks.after.mockImplementation((cb: () => Promise<void>) => {
      scheduledCallback = cb;
    });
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

    const result = await cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ scheduled: true });
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.runBackground).not.toHaveBeenCalled();

    const before = Date.now();
    await scheduledCallback?.();
    expect(mocks.runBackground).toHaveBeenCalledTimes(1);
    const [callArgs] = mocks.runBackground.mock.calls[0];
    expect(callArgs.orderId).toBe(ORDER_ID);
    expect(callArgs.environment).toBe('production');
    expect(callArgs.deadlineMs - before).toBeGreaterThanOrEqual(85_000);
  });

  it('detaches best-effort release when after() is unavailable outside request scope', async () => {
    mocks.after.mockImplementation(() => {
      throw new Error('outside request scope');
    });
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.connect.mockReturnValue(null);

    const result = cancelGuestOxygenBookingAfterOrderCancel(
      { rpc },
      ORDER_ID,
      TRACKING_TOKEN
    );

    expect(result).toEqual({ scheduled: true });
    await vi.waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledTimes(1);
    });
  });

  it('logs worker exceptions inside the scheduled release without rejecting', async () => {
    let scheduledCallback: (() => Promise<void>) | undefined;
    mocks.after.mockImplementation((cb: () => Promise<void>) => {
      scheduledCallback = cb;
    });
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
    expect(result).toEqual({ scheduled: true });

    await expect(scheduledCallback?.()).resolves.toBeUndefined();
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });

  it('catches rejected probe RPC calls in both after() and detached fallback paths', async () => {
    let scheduledCallback: (() => Promise<void>) | undefined;
    mocks.after.mockImplementationOnce((cb: () => Promise<void>) => {
      scheduledCallback = cb;
    });
    const rejectingRpc = vi
      .fn()
      .mockRejectedValue(new Error('rpc transport crash'));

    const scheduledResult = cancelGuestOxygenBookingAfterOrderCancel(
      { rpc: rejectingRpc },
      ORDER_ID,
      TRACKING_TOKEN
    );
    expect(scheduledResult).toEqual({ scheduled: true });
    await expect(scheduledCallback?.()).resolves.toBeUndefined();
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);

    mocks.loggerError.mockClear();
    mocks.after.mockImplementationOnce(() => {
      throw new Error('outside request scope');
    });
    const throwingRpc = vi.fn(() => {
      throw new Error('sync rpc throw');
    });

    const detachedResult = cancelGuestOxygenBookingAfterOrderCancel(
      { rpc: throwingRpc },
      ORDER_ID,
      TRACKING_TOKEN
    );
    expect(detachedResult).toEqual({ scheduled: true });
    await vi.waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledTimes(1);
    });
  });
});
