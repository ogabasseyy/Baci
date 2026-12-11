// @vitest-environment node

import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockCheckCsrfProtection,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockSupabase,
  mockSupabaseUpdates,
  setupAuth,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/resolve', () => {
  it('returns 401 when not authenticated', async () => {
    await setupAuth({ authenticated: false });

    const response = await POST(createRequest(validBody));

    expect(response.status).toBe(401);
  });

  it('returns 403 when user lacks permission', async () => {
    await setupAuth({ authenticated: true, hasAccess: false });

    const response = await POST(createRequest(validBody));

    expect(response.status).toBe(403);
  });

  it('returns 400 for invalid body', async () => {
    await setupAuth({ authenticated: true, hasAccess: true });

    const response = await POST(
      createRequest({ negotiationId: 'not-uuid', status: 'accepted' })
    );

    expect(response.status).toBe(400);
  });

  it('returns 403 when csrf validation fails', async () => {
    await setupAuth({ authenticated: true, hasAccess: true });
    mockCheckCsrfProtection.mockResolvedValueOnce({
      valid: false,
      response: NextResponse.json(
        { error: 'Invalid CSRF token' },
        { status: 403 }
      ),
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(403);
    expect(data).toEqual({ error: 'Invalid CSRF token' });
    expect(mockSupabase.from).not.toHaveBeenCalled();
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });

  it('returns conflict when the negotiation is no longer pending', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates({
      data: null,
      error: { code: 'PGRST116', message: 'No rows' },
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data).toEqual({
      error: 'This request was already handled. Pull to refresh.',
      code: 'already_resolved',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });

  it('returns an update failure when the pending status update fails', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockSupabaseUpdates({
      data: null,
      error: { code: '57014', message: 'statement timeout' },
    });

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(502);
    expect(data).toEqual({
      error: 'Failed to resolve. Please try again.',
      code: 'update_failed',
    });
    expect(mockNotifyGuestNegotiationResponseByEmail).not.toHaveBeenCalled();
    expect(mockNotifyNegotiationResponse).not.toHaveBeenCalled();
  });
});
