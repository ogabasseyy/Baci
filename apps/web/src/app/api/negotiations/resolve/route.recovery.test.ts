// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  createRequest,
  mockLoggerError,
  mockNotifyGuestNegotiationResponseByEmail,
  mockSupabaseUpdates,
  setupAuth,
  updateCalls,
  validBody,
} from './route.test-support';

const { POST } = await import('./route');

describe('POST /api/negotiations/resolve recovery', () => {
  it('rolls the status back when notification delivery fails', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockNotifyGuestNegotiationResponseByEmail.mockRejectedValueOnce(
      new Error('email provider down')
    );
    mockSupabaseUpdates(
      {
        data: {
          id: validBody.negotiationId,
          merchant_id: 'merchant-123',
          customer_id: null,
          customer_email: 'guest@example.com',
          type: 'single',
          item_info: { name: 'Product' },
          offered_price: 5000,
          status: 'accepted',
        },
        error: null,
      },
      { data: { id: validBody.negotiationId }, error: null }
    );

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(502);
    expect(data).toEqual({
      error: 'Failed to notify the customer. Please try again.',
      code: 'notification_failed',
    });
    expect(updateCalls[1]).toMatchObject({
      payload: { status: 'pending', counter_offer: null },
    });
    expect(updateCalls[1]?.eq).toEqual([
      ['id', validBody.negotiationId],
      ['merchant_id', 'merchant-123'],
      ['status', 'accepted'],
    ]);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Failed to resolve negotiation request',
        negotiationId: validBody.negotiationId,
      })
    );
  });

  it('surfaces rollback failure when notification delivery fails after status update', async () => {
    await setupAuth({
      authenticated: true,
      hasAccess: true,
      merchantId: 'merchant-123',
    });
    mockNotifyGuestNegotiationResponseByEmail.mockRejectedValueOnce(
      new Error('email provider down')
    );
    mockSupabaseUpdates(
      {
        data: {
          id: validBody.negotiationId,
          merchant_id: 'merchant-123',
          customer_id: null,
          customer_email: 'guest@example.com',
          type: 'single',
          item_info: { name: 'Product' },
          offered_price: 5000,
          status: 'accepted',
        },
        error: null,
      },
      { data: null, error: { message: 'rollback denied' } }
    );

    const response = await POST(createRequest(validBody));
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data).toEqual({
      error:
        'Failed to notify the customer and restore request state. Please refresh before retrying.',
      code: 'rollback_failed',
    });
    expect(updateCalls[1]).toMatchObject({
      payload: { status: 'pending', counter_offer: null },
    });
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Failed to resolve negotiation request',
        negotiationId: validBody.negotiationId,
        rolledBack: false,
      })
    );
  });
});
