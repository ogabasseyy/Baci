// @vitest-environment node

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

// =============================================================================
// Mocks
// =============================================================================

const mockNotifyNegotiationResponse = vi
  .fn()
  .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
const mockNotifyGuestNegotiationResponseByEmail = vi
  .fn()
  .mockResolvedValue(undefined);

vi.mock('@/lib/negotiation-notifications', () => ({
  notifyGuestNegotiationResponseByEmail: (...args: unknown[]) =>
    mockNotifyGuestNegotiationResponseByEmail(...args),
  notifyNegotiationResponse: (...args: unknown[]) =>
    mockNotifyNegotiationResponse(...args),
}));

const mockUser = { id: 'user-123' } as never;
const mockSupabase = {
  from: vi.fn(),
};

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(),
  getUserAccess: vi.fn(),
  hasPermission: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// =============================================================================
// Helpers
// =============================================================================

function createRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/negotiations/notify', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token',
    },
  });
}

function createCookieRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/negotiations/notify', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

const validBody = {
  negotiationId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
};

function mockSupabaseQuery(
  data: unknown,
  error: { message: string } | null = null
) {
  mockSupabase.from.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data, error }),
        }),
      }),
    }),
  });
}

async function setupAuth(options: {
  authenticated?: boolean;
  hasAccess?: boolean;
  merchantId?: string;
}) {
  const { authenticateApiRequest, getUserAccess, hasPermission } = await import(
    '@/lib/api-auth'
  );

  if (options.authenticated === false) {
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: null,
      error: 'No session',
      supabase: null,
    });
  } else {
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: mockUser,
      error: null,
      supabase: mockSupabase as never,
    });
  }

  if (options.hasAccess === false) {
    vi.mocked(getUserAccess).mockResolvedValue(null);
    vi.mocked(hasPermission).mockReturnValue(false);
  } else {
    vi.mocked(getUserAccess).mockResolvedValue({
      merchantId: options.merchantId ?? 'merchant-123',
      role: 'owner',
      permissions: {},
    } as never);
    vi.mocked(hasPermission).mockReturnValue(true);
  }
}

// =============================================================================
// Tests
// =============================================================================

describe('POST /api/negotiations/notify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNotifyNegotiationResponse.mockResolvedValue({
      sent: 1,
      failed: 0,
      errors: [],
    });
    mockNotifyGuestNegotiationResponseByEmail.mockResolvedValue(undefined);
  });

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
