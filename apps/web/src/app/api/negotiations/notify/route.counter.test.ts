// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockNotifyNegotiationResponse,
  mockSupabaseQuery,
  setupAuth,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/notify counter', () => {
  it.each([
    6000.5,
    null,
    6000.501,
    10000000000,
  ])('retries a counter using its saved amount %s', async (counterOffer) => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: 'customer-456',
      type: 'total',
      status: 'countered',
      offered_price: 5000,
      counter_offer: counterOffer,
    });
    const response = await POST(createRequest(validBody));
    if (counterOffer !== 6000.5) {
      expect(response.status).toBe(400);
      expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
    } else {
      expect(response.status).toBe(200);
      expect(mockNotifyNegotiationResponse).toHaveBeenCalledWith(
        'customer-456',
        'merchant-123',
        'total',
        'countered',
        validBody.negotiationId,
        null,
        counterOffer,
        null,
        'NGN'
      );
    }
  });

  it('offers manual contact when a counter retry has only a phone number', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_phone: '+2348012345678',
      type: 'total',
      status: 'countered',
      counter_offer: 6000.5,
    });
    const response = await POST(createRequest(validBody));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      notified: false,
      reason: 'no_customer_email',
      manualContactAvailable: true,
    });
  });
});
