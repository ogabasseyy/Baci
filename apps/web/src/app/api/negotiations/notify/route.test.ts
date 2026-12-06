// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createCookieRequest,
  createRequest,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockSupabase,
  mockSupabaseQuery,
  setupAuth,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/notify', () => {
  it('returns 401 when not authenticated', async () => {
    await setupAuth({ authenticated: false });

    const request = createRequest(validBody);
    const response = await POST(request);

    expect(response.status).toBe(401);
  });

  it('returns 403 when user lacks permission', async () => {
    await setupAuth({ authenticated: true, hasAccess: false });

    const request = createRequest(validBody);
    const response = await POST(request);

    expect(response.status).toBe(403);
  });

  it('returns 400 for invalid body', async () => {
    await setupAuth({ authenticated: true, hasAccess: true });

    const request = createRequest({ negotiationId: 'not-uuid' });
    const response = await POST(request);

    expect(response.status).toBe(400);
  });

  it('returns 403 when browser-authenticated requests fail CSRF validation', async () => {
    await setupAuth({ authenticated: true, hasAccess: true });

    const request = createCookieRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(403);
    expect(data.error).toBe('Invalid CSRF token');
    expect(mockSupabase.from).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });

  it('returns 404 when negotiation not found', async () => {
    await setupAuth({ authenticated: true, hasAccess: true });
    mockSupabaseQuery(null, { message: 'Not found' });

    const request = createRequest(validBody);
    const response = await POST(request);

    expect(response.status).toBe(404);
  });

  it('returns 404 when merchant does not own negotiation (scoped query)', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });

    // Scoped query .eq('merchant_id', 'merchant-123') finds nothing for a different merchant
    mockSupabaseQuery(null, { message: 'Not found' });

    const request = createRequest(validBody);
    const response = await POST(request);

    expect(response.status).toBe(404);
  });

  it('returns 400 when negotiation is not yet resolved', async () => {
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
      status: 'pending',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Negotiation has not been resolved yet');
  });

  it('reports no delivery channel when push reaches no devices and no email exists', async () => {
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
      customer_email: null,
      type: 'single',
      item_info: { name: 'Cool Sneakers' },
      offered_price: 5000,
      status: 'accepted',
    });

    const request = createRequest(validBody);
    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      notified: false,
      reason: 'no_delivery_channel',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
  });
});
