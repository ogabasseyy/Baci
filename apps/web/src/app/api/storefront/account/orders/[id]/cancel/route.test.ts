import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockSendOrderCancellationEmail = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockCancelOxygenBooking = vi.fn();
const mockRpc = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/order-cancellation-email', () => ({
  sendOrderCancellationEmail: (...args: unknown[]) =>
    mockSendOrderCancellationEmail(...args),
}));

vi.mock('@/lib/rate-limiter', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('./cancel-oxygen-booking-after-order-cancel', () => ({
  cancelOxygenBookingAfterOrderCancel: (...args: unknown[]) =>
    mockCancelOxygenBooking(...args),
}));

import { POST } from './route';

const ORDER_ID = '00000000-0000-4000-8000-000000000abc';

function makeRequest(body?: unknown) {
  return new NextRequest(
    `http://localhost:3000/api/storefront/account/orders/${ORDER_ID}/cancel`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }
  );
}

const params = Promise.resolve({ id: ORDER_ID });

function orderRow(
  paymentMethod: string | null,
  extras?: { payment_status?: string; amount_paid?: number }
) {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue({
            data:
              paymentMethod === null
                ? null
                : { payment_method: paymentMethod, ...extras },
            error: null,
          }),
        })),
      })),
    })),
  };
}

function authOk(
  paymentMethod: string | null = 'card',
  extras?: { payment_status?: string; amount_paid?: number }
) {
  mockAuthenticateApiRequest.mockResolvedValue({
    user: { id: 'user-1' },
    error: null,
    supabase: { rpc: mockRpc, ...orderRow(paymentMethod, extras) },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckCsrfProtection.mockResolvedValue({ valid: true, response: null });
  mockCheckRateLimit.mockResolvedValue(true);
  mockCancelOxygenBooking.mockResolvedValue({ released: true });
  mockSendOrderCancellationEmail.mockResolvedValue({ success: true });
});

describe('POST /api/storefront/account/orders/[id]/cancel', () => {
  it('returns 401 when the request is not authenticated', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      error: 'Not authenticated',
      supabase: null,
    });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('checks auth before CSRF', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      error: 'Not authenticated',
      supabase: null,
    });

    await POST(makeRequest({}), { params });

    expect(mockCheckCsrfProtection).not.toHaveBeenCalled();
  });

  it('returns 403 when CSRF validation fails', async () => {
    authOk();
    mockCheckCsrfProtection.mockResolvedValue({ valid: false, response: null });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 429 when the customer cancellation rate limit is exceeded', async () => {
    authOk();
    mockCheckRateLimit.mockResolvedValue(false);

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    await expect(res.json()).resolves.toEqual({
      error: 'Rate limit exceeded. Please try again later.',
    });
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      'storefront_account_order_cancel',
      5,
      1
    );
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 400 when the order id is not a valid UUID', async () => {
    authOk();
    const invalidParams = Promise.resolve({ id: 'not-a-uuid' });

    const res = await POST(makeRequest({}), { params: invalidParams });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid order id');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid reason', async () => {
    authOk();

    const res = await POST(makeRequest({ reason: 123 }), { params });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'Invalid input',
      code: 'invalid_input',
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 404 when the order is not found / not owned', async () => {
    authOk();
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'order_not_found', code: 'P0002' },
    });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(404);
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('returns 409 when the order is not cancellable', async () => {
    authOk();
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'order_not_cancellable', code: 'P0001' },
    });

    const res = await POST(makeRequest({ reason: 'Changed my mind' }), {
      params,
    });

    expect(res.status).toBe(409);
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('returns 500 and skips email for an unexpected RPC failure', async () => {
    authOk();
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'database unavailable', code: 'XX000' },
    });

    const res = await POST(makeRequest({ reason: 'Changed my mind' }), {
      params,
    });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Failed to cancel order',
    });
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('cancels and sends the cancellation email on success', async () => {
    authOk();
    mockRpc.mockResolvedValue({ data: true, error: null });

    const res = await POST(makeRequest({ reason: 'Ordered by mistake' }), {
      params,
    });

    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('cancel_order_as_customer', {
      p_order_id: ORDER_ID,
      p_reason: 'Ordered by mistake',
    });
    expect(mockSendOrderCancellationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: ORDER_ID,
        cancelledBy: 'customer',
        reason: 'Ordered by mistake',
      })
    );
  });

  it('does not send an email when the order was already cancelled (no-op)', async () => {
    authOk();
    mockRpc.mockResolvedValue({ data: false, error: null });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(200);
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('still returns 200 when the cancellation email fails (best-effort)', async () => {
    authOk();
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockSendOrderCancellationEmail.mockResolvedValue({
      success: false,
      error: 'zeptomail down',
    });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(200);
  });

  it('routes REDVAULT orders through the scoped cancellation RPC', async () => {
    authOk('uba_redvault');
    mockRpc.mockResolvedValue({ data: true, error: null });

    const res = await POST(makeRequest({ reason: 'Changed my mind' }), {
      params,
    });

    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith(
      'cancel_uba_redvault_order_as_customer',
      {
        p_order_id: ORDER_ID,
        p_reason: 'Changed my mind',
      }
    );
    expect(mockSendOrderCancellationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: ORDER_ID, cancelledBy: 'customer' })
    );
  });

  it('maps a REDVAULT funds-in-flight rejection to 409', async () => {
    authOk('uba_redvault');
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'redvault_customer_cancel_active', code: 'P0001' },
    });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(409);
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('falls through to the generic RPC when the order row is unreadable', async () => {
    authOk(null);
    mockRpc.mockResolvedValue({ data: true, error: null });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('cancel_order_as_customer', {
      p_order_id: ORDER_ID,
      p_reason: null,
    });
  });

  it('fails closed when the payment-method lookup errors', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: {
        rpc: mockRpc,
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: null,
                error: { message: 'connection reset' },
              }),
            })),
          })),
        })),
      },
    });

    const res = await POST(makeRequest({}), { params });
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.code).toBe('order_lookup_failed');
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSendOrderCancellationEmail).not.toHaveBeenCalled();
  });

  it('passes paid amount_paid as refundAmount for paid customer cancellations', async () => {
    authOk('paystack', { payment_status: 'paid', amount_paid: 42500 });
    mockRpc.mockResolvedValue({ data: true, error: null });

    const res = await POST(makeRequest({}), { params });

    expect(res.status).toBe(200);
    expect(mockSendOrderCancellationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: ORDER_ID,
        cancelledBy: 'customer',
        refundAmount: 42500,
      })
    );
  });

  it('releases Oxygen booking ONLY after cancel_order_as_customer succeeds, never on 409', async () => {
    authOk('oxygen', { payment_status: 'unpaid', amount_paid: 0 });
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'order_not_cancellable', code: 'P0001' },
    });

    const blockedRes = await POST(makeRequest({}), { params });
    expect(blockedRes.status).toBe(409);
    expect(mockRpc).toHaveBeenCalledWith('cancel_order_as_customer', {
      p_order_id: ORDER_ID,
      p_reason: null,
    });
    expect(mockCancelOxygenBooking).not.toHaveBeenCalled();

    vi.clearAllMocks();
    authOk('oxygen', { payment_status: 'unpaid', amount_paid: 0 });
    const callOrder: string[] = [];
    mockRpc.mockImplementation(async () => {
      callOrder.push('rpc');
      return { data: true, error: null };
    });
    mockCancelOxygenBooking.mockImplementation(async () => {
      callOrder.push('oxygen');
      return { released: true };
    });

    const okRes = await POST(makeRequest({}), { params });
    expect(okRes.status).toBe(200);
    expect(callOrder).toEqual(['rpc', 'oxygen']);
    expect(mockCancelOxygenBooking).toHaveBeenCalledWith(
      expect.anything(),
      ORDER_ID
    );
  });

  it('still returns 200 when post-cancel Oxygen booking release fails transiently', async () => {
    authOk('oxygen', { payment_status: 'unpaid', amount_paid: 0 });
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockCancelOxygenBooking.mockResolvedValue({
      released: false,
      reason: 'cancel_booking_failed',
    });

    const res = await POST(makeRequest({ reason: 'Changed mind' }), { params });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      cancelled: true,
    });
    expect(mockSendOrderCancellationEmail).toHaveBeenCalledTimes(1);
  });
});
