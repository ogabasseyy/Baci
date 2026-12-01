import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const mockJuicywayRequest = vi.fn();

vi.mock('./client', () => ({
  JUICYWAY_BASE_URL: 'https://sandbox.spendjuice.com',
  JUICYWAY_SECRET_KEY: 'sk_test_key',
  juicywayRequest: (...args: unknown[]) => mockJuicywayRequest(...args),
}));

import { verifyPayment } from './verify-payment';

describe('verifyPayment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns success true when payment succeeded', async () => {
    const paymentId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValue({
      success: true,
      data: {
        id: paymentId,
        status: 'succeeded',
        amount: 5000,
        currency: 'USDT',
      },
    });

    const result = await verifyPayment(paymentId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.success).toBe(true);
      expect(result.data.status).toBe('succeeded');
      expect(result.data.payment).toEqual({
        id: paymentId,
        amount: 5000,
        currency: 'USDT',
        status: 'succeeded',
      });
    }
  });

  it('returns success false when payment failed', async () => {
    const paymentId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValue({
      success: true,
      data: { id: paymentId, status: 'failed', amount: 5000, currency: 'USDT' },
    });

    const result = await verifyPayment(paymentId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.success).toBe(false);
      expect(result.data.status).toBe('failed');
    }
  });

  it('propagates validation errors for non-UUID IDs', async () => {
    const result = await verifyPayment('bad-id');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VALIDATION_ERROR');
    }
    expect(mockJuicywayRequest).not.toHaveBeenCalled();
  });

  it('queries /payment-sessions/{sessionId} first when a distinct sessionId is provided', async () => {
    const paymentId = '550e8400-e29b-41d4-a716-446655440000';
    const sessionId = '660e8400-e29b-41d4-a716-446655440111';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: true,
      data: {
        data: {
          status: 'pending',
          payment: {
            id: paymentId,
            status: 'succeeded',
            amount: 18827,
            currency: 'USDT',
            reference: 'baci_test_123',
          },
        },
      },
    });

    const result = await verifyPayment(paymentId, sessionId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.success).toBe(true);
      expect(result.data.status).toBe('succeeded');
      expect(result.data.payment).toEqual({
        id: paymentId,
        amount: 18827,
        currency: 'USDT',
        status: 'succeeded',
        reference: 'baci_test_123',
      });
    }
    expect(mockJuicywayRequest).toHaveBeenCalledTimes(1);
    expect(mockJuicywayRequest).toHaveBeenCalledWith(
      `/payment-sessions/${sessionId}`,
      { method: 'GET', signal: undefined }
    );
  });

  it('normalizes post-capture "captured" status to non-terminal "processing"', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: true,
      data: {
        data: {
          status: 'captured',
          payment: {
            id: sessionId,
            status: 'captured',
            amount: 18827,
            currency: 'USDT',
            reference: 'baci_captured_1',
          },
        },
      },
    });

    const result = await verifyPayment(sessionId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.success).toBe(false);
      expect(result.data.status).toBe('processing');
      expect(result.data.payment.status).toBe('processing');
    }
  });

  it('falls back to /payments/{paymentId} when /payment-sessions/{sessionId} returns HTTP_404', async () => {
    const paymentId = '550e8400-e29b-41d4-a716-446655440000';
    const sessionId = '660e8400-e29b-41d4-a716-446655440111';
    mockJuicywayRequest
      .mockResolvedValueOnce({
        success: false,
        error: 'Session not found',
        code: 'HTTP_404',
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          id: paymentId,
          status: 'succeeded',
          amount: 5000,
          currency: 'USDT',
          reference: 'ref_fallback',
        },
      });

    const result = await verifyPayment(paymentId, sessionId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.success).toBe(true);
      expect(result.data.status).toBe('succeeded');
      expect(result.data.payment.reference).toBe('ref_fallback');
    }
    expect(mockJuicywayRequest).toHaveBeenCalledTimes(2);
    expect(mockJuicywayRequest).toHaveBeenNthCalledWith(
      1,
      `/payment-sessions/${sessionId}`,
      { method: 'GET', signal: undefined }
    );
    expect(mockJuicywayRequest).toHaveBeenNthCalledWith(
      2,
      `/payments/${paymentId}`,
      { method: 'GET' }
    );
  });

  it('does not fall back to /payments/{id} when /payment-sessions/{id} returns HTTP_401', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: false,
      error: 'Unauthenticated',
      code: 'HTTP_401',
    });

    const result = await verifyPayment(sessionId);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('HTTP_401');
      expect(result.error).toBe('Unauthenticated');
    }
    expect(mockJuicywayRequest).toHaveBeenCalledTimes(1);
  });

  it('returns INVALID_RESPONSE when amount or currency is missing', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: true,
      data: { id: sessionId, status: 'succeeded' },
    });

    const result = await verifyPayment(sessionId);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('INVALID_RESPONSE');
    }
  });

  it('falls back to complete outer session fields when nested payment is incomplete, without mixing objects', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: true,
      data: {
        id: sessionId,
        status: 'pending',
        amount: 5000,
        currency: 'USDT',
        payment: { id: 'nested-incomplete' },
      },
    });

    const result = await verifyPayment(sessionId);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe('pending');
      expect(result.data.payment).toEqual({
        id: sessionId,
        amount: 5000,
        currency: 'USDT',
        status: 'pending',
      });
    }
  });

  it('returns INVALID_RESPONSE when neither nested payment nor outer session is complete', async () => {
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    mockJuicywayRequest.mockResolvedValueOnce({
      success: true,
      data: {
        status: 'pending',
        payment: { id: sessionId, amount: 5000, currency: 'USDT' },
      },
    });

    const result = await verifyPayment(sessionId);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('INVALID_RESPONSE');
    }
  });
});
