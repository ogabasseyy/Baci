// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockSupabaseQuery,
  setupAuth,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/notify delivery', () => {
  it('sends email for guest negotiations when customer_email is present', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: null,
      customer_email: 'guest@example.com',
      type: 'single',
      item_info: { name: 'Product' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({ notified: true, channel: 'email' });
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
    expect(mockNotifyGuestNegotiationResponseByEmail).toHaveBeenCalledWith({
      acceptedPrice: 5000,
      email: 'guest@example.com',
      itemName: 'Product',
      merchantId: 'merchant-123',
      negotiationId: validBody.negotiationId,
      negotiationType: 'single',
      productSlug: null,
      status: 'accepted',
    });
  });

  it('returns 500 when guest email notification fails', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockNotifyGuestNegotiationResponseByEmail.mockRejectedValueOnce(
      new Error('provider unavailable')
    );

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: null,
      customer_email: 'guest@example.com',
      type: 'single',
      item_info: { name: 'Product' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data).toEqual({
      notified: false,
      reason: 'notification_failed',
    });
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });

  it('returns notified false for guest negotiations without customer_email', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: null,
      customer_email: null,
      type: 'single',
      item_info: { name: 'Product' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({ notified: false, reason: 'no_customer_email' });
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
  });

  it('sends push notification for authenticated customer negotiation', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: 'customer-456',
      type: 'single',
      item_info: { name: 'Cool Sneakers' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({ notified: true });
    expect(mockNotifyNegotiationResponse).toHaveBeenCalledWith(
      'customer-456',
      'merchant-123',
      'single',
      'accepted',
      validBody.negotiationId,
      'Cool Sneakers',
      5000,
      null,
      'NGN'
    );
  });

  it('falls back to captured email when authenticated customer push reaches no devices', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockNotifyNegotiationResponse.mockResolvedValueOnce({
      sent: 0,
      failed: 0,
      errors: [],
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: 'customer-456',
      customer_email: 'customer@example.com',
      type: 'single',
      item_info: { name: 'Cool Sneakers', product_slug: 'cool-sneakers' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({ notified: true, channel: 'email' });
    expect(mockNotifyGuestNegotiationResponseByEmail).toHaveBeenCalledWith({
      acceptedPrice: 5000,
      email: 'customer@example.com',
      itemName: 'Cool Sneakers',
      merchantId: 'merchant-123',
      negotiationId: validBody.negotiationId,
      negotiationType: 'single',
      productSlug: 'cool-sneakers',
      status: 'accepted',
    });
  });

  it('returns 400 for invalid negotiation type', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: 'customer-456',
      type: 'invalid_type',
      item_info: null,
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid negotiation type');
  });

  it('returns no delivery channel when push delivery fails without fallback email', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    mockSupabaseQuery({
      id: validBody.negotiationId,
      merchant_id: 'merchant-123',
      customer_id: 'customer-456',
      type: 'single',
      item_info: { name: 'Product' },
      offered_price: 5000,
      status: 'accepted',
    });

    mockNotifyNegotiationResponse.mockRejectedValueOnce(
      new Error('Push service unavailable')
    );

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      notified: false,
      reason: 'no_delivery_channel',
    });
  });

  it('passes null acceptedPrice for rejected negotiations', async () => {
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
      item_info: null,
      offered_price: 8000,
      status: 'rejected',
    });

    const request = createRequest(validBody);
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mockNotifyNegotiationResponse).toHaveBeenCalledWith(
      'customer-456',
      'merchant-123',
      'total',
      'rejected',
      validBody.negotiationId,
      null,
      null,
      null,
      'NGN'
    );
  });
});
