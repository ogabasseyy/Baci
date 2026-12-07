// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockPendingCounter,
  mockSupabase,
  mockSupabaseUpdates,
  setupAuth,
  updateCalls,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/resolve counter', () => {
  it.each([
    undefined,
    0,
    -1,
    12.345,
    10000000000,
  ])('rejects invalid counter amount %s', async (counterOffer) => {
    await setupAuth({ authenticated: true, hasAccess: true });
    const response = await POST(
      createRequest({ ...validBody, status: 'countered', counterOffer })
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it.each([
    'accepted',
    'rejected',
  ])('rejects a counter amount on %s', async (status) => {
    await setupAuth({ authenticated: true, hasAccess: true });
    const response = await POST(
      createRequest({ ...validBody, status, counterOffer: 5000 })
    );
    expect(response.status).toBe(400);
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });

  it.each([
    [null, 409],
    [{ message: 'Read failed' }, 502],
  ] as const)('returns %s without writing a counter when the pending state cannot be read', async (error, status) => {
    await setupAuth({ authenticated: true, hasAccess: true });
    mockSupabaseUpdates();
    mockPendingCounter.mockResolvedValueOnce({ data: null, error });

    const response = await POST(
      createRequest({ ...validBody, status: 'countered', counterOffer: 6000 })
    );

    expect(response.status).toBe(status);
    expect(updateCalls).toHaveLength(0);
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
  });

  it('saves a merchant-scoped counter offer and notifies the customer with its amount', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates({
      data: {
        id: validBody.negotiationId,
        merchant_id: 'merchant-123',
        customer_id: null,
        customer_email: 'guest@example.com',
        customer_phone: null,
        type: 'single',
        item_info: { name: 'Product' },
        offered_price: 5000,
        counter_offer: 6000,
        status: 'countered',
      },
      error: null,
    });
    const response = await POST(
      createRequest({ ...validBody, status: 'countered', counterOffer: 6000 })
    );
    expect(response.status).toBe(200);
    expect(updateCalls[0]).toMatchObject({
      payload: { status: 'countered', counter_offer: 6000 },
    });
    expect(updateCalls[0].eq).toContainEqual(['merchant_id', 'merchant-123']);
    expect(updateCalls[0].eq).toContainEqual(['status', 'pending']);
    expect(mockNotifyGuestNegotiationResponseByEmail).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'countered', acceptedPrice: 6000 })
    );
  });

  it.each([
    null,
    'customer-456',
  ])('preserves the counter when email delivery is uncertain for %s', async (customerId) => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates({
      data: {
        id: validBody.negotiationId,
        merchant_id: 'merchant-123',
        customer_id: customerId,
        customer_email: 'customer@example.com',
        type: 'total',
        status: 'countered',
        counter_offer: 6000.5,
      },
      error: null,
    });
    if (customerId) {
      mockNotifyNegotiationResponse.mockResolvedValueOnce({
        sent: 0,
        failed: 1,
        errors: [],
      });
    }
    mockNotifyGuestNegotiationResponseByEmail.mockResolvedValueOnce('unknown');
    const response = await POST(
      createRequest({
        ...validBody,
        status: 'countered',
        counterOffer: 6000.5,
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'countered',
      notified: false,
      reason: 'delivery_uncertain',
    });
    expect(updateCalls).toHaveLength(1);
  });

  it('preserves the saved counter if push is uncertain and email fails', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates({
      data: {
        id: validBody.negotiationId,
        merchant_id: 'merchant-123',
        customer_id: 'customer-456',
        customer_email: 'customer@example.com',
        type: 'total',
        status: 'countered',
        counter_offer: 6000.5,
      },
      error: null,
    });
    mockNotifyNegotiationResponse.mockResolvedValueOnce({
      sent: 0,
      failed: 1,
      errors: [],
      deliveryOutcome: 'unknown',
    });
    mockNotifyGuestNegotiationResponseByEmail.mockRejectedValueOnce(
      new Error('Email failed')
    );
    const response = await POST(
      createRequest({
        ...validBody,
        status: 'countered',
        counterOffer: 6000.5,
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'countered',
      notified: false,
      reason: 'delivery_uncertain',
    });
    expect(updateCalls).toHaveLength(1);
  });

  it.each([
    null,
    5500,
  ])('restores pending state and the previous counter amount %s if delivery fails', async (previousCounterOffer) => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates(
      {
        data: {
          id: validBody.negotiationId,
          merchant_id: 'merchant-123',
          customer_id: null,
          customer_email: 'guest@example.com',
          type: 'total',
          item_info: null,
          offered_price: 5000,
          counter_offer: 6000,
          status: 'countered',
        },
        error: null,
      },
      { data: { id: validBody.negotiationId }, error: null }
    );
    mockPendingCounter.mockResolvedValueOnce({
      data: { counter_offer: previousCounterOffer },
      error: null,
    });
    mockNotifyGuestNegotiationResponseByEmail.mockRejectedValueOnce(
      new Error('Delivery failed')
    );
    const response = await POST(
      createRequest({ ...validBody, status: 'countered', counterOffer: 6000 })
    );
    expect(response.status).toBe(502);
    expect(updateCalls[1].payload).toEqual({
      status: 'pending',
      counter_offer: previousCounterOffer,
    });
    expect(updateCalls[1].eq).toContainEqual(['counter_offer', 6000]);
  });

  it('rolls back and reports invalid data if the saved counter amount is missing', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates(
      {
        data: {
          id: validBody.negotiationId,
          merchant_id: 'merchant-123',
          customer_id: null,
          customer_email: 'guest@example.com',
          type: 'total',
          item_info: null,
          offered_price: 5000,
          counter_offer: null,
          status: 'countered',
        },
        error: null,
      },
      { data: { id: validBody.negotiationId }, error: null }
    );
    const response = await POST(
      createRequest({ ...validBody, status: 'countered', counterOffer: 6000 })
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: 'invalid_saved_negotiation',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
    expect(updateCalls[1].payload).toEqual({
      status: 'pending',
      counter_offer: null,
    });
  });
});
