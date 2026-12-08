import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckRateLimit = vi.fn();
const mockRpc = vi.fn();
const mockCreateAnonClient = vi.fn();
const mockConnectOxygenRuntime = vi.fn();
const mockRunOxygenBookingCancellationBackground = vi.fn();
const mockAfter = vi.fn();

vi.mock('next/server', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    after: (...args: unknown[]) => mockAfter(...args),
  };
});

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  createRateLimitResponse: (
    limit: number,
    remaining: number,
    resetTime: number
  ) =>
    new Response(JSON.stringify({ error: 'Rate limited' }), {
      status: 429,
      headers: {
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': String(remaining),
        'X-RateLimit-Reset': String(resetTime),
      },
    }),
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: (...args: unknown[]) => mockCreateAnonClient(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: (...args: unknown[]) =>
    mockConnectOxygenRuntime(...args),
}));

vi.mock('@/lib/payments/oxygen/background-booking-cancellation', () => ({
  runOxygenBookingCancellationBackground: (...args: unknown[]) =>
    mockRunOxygenBookingCancellationBackground(...args),
}));

import { POST } from './route';

const ORDER_ID = '00000000-0000-4000-8000-000000000abc';
const TRACKING_TOKEN = 'tracking-token-abc';

function makeRequest(body?: unknown) {
  return new NextRequest(
    `http://localhost:3000/api/storefront/orders/${ORDER_ID}/cancel`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }
  );
}

const params = Promise.resolve({ id: ORDER_ID });

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    limit: 100,
    remaining: 99,
    resetTime: Date.now() + 60_000,
  });
  mockCreateAnonClient.mockReturnValue({ rpc: mockRpc });
  mockConnectOxygenRuntime.mockReturnValue(null);
  mockRunOxygenBookingCancellationBackground.mockResolvedValue({
    completed: 0,
    failed: 0,
  });
});

describe('POST /api/storefront/orders/[id]/cancel', () => {
  it('returns 429 when the IP rate limit is exceeded', async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      limit: 5,
      remaining: 0,
      resetTime: Date.now() + 60_000,
    });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(429);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid order id', async () => {
    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });

    expect(res.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 400 when the tracking token is missing', async () => {
    const res = await POST(makeRequest({ reason: 'changed my mind' }), {
      params,
    });

    expect(res.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('cancels through the token-gated RPC with no privileged client', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });

    const res = await POST(
      makeRequest({ tracking_token: TRACKING_TOKEN, reason: 'changed lanes' }),
      { params }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, cancelled: true });
    expect(mockRpc).toHaveBeenNthCalledWith(
      1,
      'cancel_storefront_order_as_guest',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TRACKING_TOKEN,
        p_reason: 'changed lanes',
      }
    );
    expect(mockRpc).toHaveBeenNthCalledWith(
      2,
      'guest_order_has_pending_oxygen_release',
      {
        p_order_id: ORDER_ID,
        p_tracking_token: TRACKING_TOKEN,
      }
    );
    expect(mockConnectOxygenRuntime).not.toHaveBeenCalled();
    // No service-role client is constructed: the anon client is the only
    // database client in this request graph, while notification/refund side
    // effects are drained out-of-band from the SQL-enqueued outbox.
    expect(mockCreateAnonClient).toHaveBeenCalledTimes(1);
  });

  it('schedules immediate scoped Oxygen booking release via after() without blocking the committed cancel response', async () => {
    let postResponseRelease: (() => Promise<void>) | undefined;
    mockAfter.mockImplementation((cb: () => Promise<void>) => {
      postResponseRelease = cb;
    });
    const worker = { rpc: vi.fn() };
    const provider = { environment: 'production', call: vi.fn() };
    const hosts = new Set(['store.example']);
    mockConnectOxygenRuntime.mockReturnValue({
      worker: vi.fn().mockResolvedValue(worker),
      provider,
      partnerReference: 'partner-ref',
      environment: 'production',
      hosts,
    });
    mockRunOxygenBookingCancellationBackground.mockResolvedValue({
      completed: 1,
      failed: 0,
    });
    mockRpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, cancelled: true });
    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockConnectOxygenRuntime).not.toHaveBeenCalled();

    await postResponseRelease?.();
    expect(mockConnectOxygenRuntime).toHaveBeenCalledTimes(1);
    expect(mockRunOxygenBookingCancellationBackground).toHaveBeenCalledWith(
      expect.objectContaining({
        worker,
        provider,
        partner: 'partner-ref',
        environment: 'production',
        hosts,
        orderId: ORDER_ID,
      })
    );
  });

  it('reports an idempotent no-op without re-driving Oxygen booking release', async () => {
    mockRpc.mockResolvedValueOnce({ data: false, error: null });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, cancelled: false });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns 404 when the token does not match', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'order_not_found', code: 'P0002' },
    });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(404);
  });

  it('returns 409 when the order is no longer cancellable', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'redvault_guest_cancel_active', code: 'P0001' },
    });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ code: 'order_not_cancellable' })
    );
  });

  it('returns 500 on unexpected RPC failures', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'boom', code: 'XX000' },
    });

    const res = await POST(makeRequest({ tracking_token: TRACKING_TOKEN }), {
      params,
    });

    expect(res.status).toBe(500);
  });
});
