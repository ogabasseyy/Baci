// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockSupabaseUpdates,
  setupAuth,
  updateCalls,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/resolve notification', () => {
  it('updates a pending guest negotiation and sends the guest email', async () => {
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
        type: 'single',
        item_info: { name: 'Product', product_slug: 'product-slug' },
        offered_price: 5000,
        status: 'accepted',
      },
      error: null,
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'accepted',
      notified: true,
      channel: 'email',
    });
    expect(updateCalls[0]).toMatchObject({
      payload: { status: 'accepted', counter_offer: null },
    });
    expect(updateCalls[0]?.eq).toEqual([
      ['id', validBody.negotiationId],
      ['merchant_id', 'merchant-123'],
      ['status', 'pending'],
    ]);
    expect(mockNotifyGuestNegotiationResponseByEmail).toHaveBeenCalledWith({
      acceptedPrice: 5000,
      email: 'guest@example.com',
      itemName: 'Product',
      merchantId: 'merchant-123',
      negotiationId: validBody.negotiationId,
      negotiationType: 'single',
      productSlug: 'product-slug',
      status: 'accepted',
    });
  });

  it('resolves guest negotiations without notification when no email is available', async () => {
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
        customer_email: null,
        type: 'single',
        item_info: { name: 'Product' },
        offered_price: 5000,
        status: 'accepted',
      },
      error: null,
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'accepted',
      notified: false,
      reason: 'no_customer_email',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });

  it('marks phone-only negotiations for manual follow-up', async () => {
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
        customer_email: null,
        customer_phone: '2348031234567',
        type: 'single',
        item_info: { name: 'Product' },
        offered_price: 5000,
        status: 'accepted',
      },
      error: null,
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'accepted',
      notified: false,
      reason: 'no_customer_email',
      manualContactAvailable: true,
    });
  });

  it('sends a customer notification for authenticated customers', async () => {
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
        customer_email: null,
        type: 'total',
        item_info: null,
        offered_price: 5000,
        status: 'rejected',
      },
      error: null,
    });

    const response = await POST(
      createRequest({
        negotiationId: validBody.negotiationId,
        status: 'rejected',
      })
    );

    expect(response.status).toBe(200);
    expect(updateCalls[0]).toMatchObject({
      payload: { status: 'rejected', counter_offer: null },
    });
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
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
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
    mockSupabaseUpdates({
      data: {
        id: validBody.negotiationId,
        merchant_id: 'merchant-123',
        customer_id: 'customer-456',
        customer_email: 'customer@example.com',
        type: 'single',
        item_info: { name: 'Product', product_slug: 'product-slug' },
        offered_price: 5000,
        status: 'accepted',
      },
      error: null,
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'accepted',
      notified: true,
      channel: 'email',
    });
    expect(mockNotifyNegotiationResponse).toHaveBeenCalledWith(
      'customer-456',
      'merchant-123',
      'single',
      'accepted',
      validBody.negotiationId,
      'Product',
      5000,
      'product-slug',
      'NGN'
    );
    expect(mockNotifyGuestNegotiationResponseByEmail).toHaveBeenCalledWith({
      acceptedPrice: 5000,
      email: 'customer@example.com',
      itemName: 'Product',
      merchantId: 'merchant-123',
      negotiationId: validBody.negotiationId,
      negotiationType: 'single',
      productSlug: 'product-slug',
      status: 'accepted',
    });
  });

  it('reports no delivery channel when customer push reaches no devices and no email exists', async () => {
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
    mockSupabaseUpdates({
      data: {
        id: validBody.negotiationId,
        merchant_id: 'merchant-123',
        customer_id: 'customer-456',
        customer_email: null,
        type: 'single',
        item_info: { name: 'Product' },
        offered_price: 5000,
        status: 'accepted',
      },
      error: null,
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'accepted',
      notified: false,
      reason: 'no_delivery_channel',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
  });
});
