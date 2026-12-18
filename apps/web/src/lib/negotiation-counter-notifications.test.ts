// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mockNotifyCustomer,
  mockSendEmail,
} from './negotiation-notifications.test-support';

const { notifyGuestNegotiationResponseByEmail, notifyNegotiationResponse } =
  await import('./negotiation-notifications');

describe('counter offer notifications', () => {
  beforeEach(() => vi.clearAllMocks());

  it('includes the counter amount in push content and navigation data', async () => {
    await notifyNegotiationResponse(
      'customer-1',
      'm1',
      'single',
      'countered',
      'n1',
      'Samsung Galaxy S21',
      220000.5
    );
    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      'customer-1',
      '🤝 New Counter Offer',
      expect.stringContaining('220,000.50'),
      expect.objectContaining({
        status: 'countered',
        counter_offer: 220000.5,
        negotiation_id: 'n1',
      }),
      'orders',
      { merchantId: 'm1' }
    );
  });

  it('does not send a counter push without a positive amount', () => {
    expect(() =>
      notifyNegotiationResponse('customer-1', 'm1', 'total', 'countered', 'n1')
    ).toThrow('A positive counter offer amount is required');
    expect(mockNotifyCustomer).not.toHaveBeenCalled();
  });

  it('reports uncertain email delivery without throwing', async () => {
    mockSendEmail.mockResolvedValueOnce({
      success: false,
      deliveryOutcome: 'unknown',
      error: 'Provider timeout',
    });
    await expect(
      notifyGuestNegotiationResponseByEmail({
        email: 'guest@example.com',
        merchantId: 'm1',
        negotiationId: 'n1',
        negotiationType: 'total',
        status: 'countered',
        acceptedPrice: 6000.5,
      })
    ).resolves.toBe('unknown');
  });

  it('sends a counter offer email with the amount and escaped item name', async () => {
    mockSendEmail.mockResolvedValueOnce({ success: true });
    await notifyGuestNegotiationResponseByEmail({
      email: 'guest@example.com',
      merchantId: 'm1',
      negotiationId: 'n1',
      negotiationType: 'single',
      status: 'countered',
      acceptedPrice: 220000.5,
      itemName: '<Samsung>',
    });
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'You received a counter offer',
        textContent: expect.stringMatching(
          /220,000\.50[\s\S]*submit a new offer/
        ),
        htmlContent: expect.stringContaining('&lt;Samsung&gt;'),
      })
    );
  });
});
