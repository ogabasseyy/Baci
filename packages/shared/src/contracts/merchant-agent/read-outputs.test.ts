import { describe, expect, it } from 'vitest';
import { MERCHANT_AGENT_CONTRACT_VERSION } from './context';
import {
  dailyBriefingOutputSchema,
  failedCheckoutListOutputSchema,
} from './read-outputs';

describe('merchant-agent read-output contracts', () => {
  it('validates dailyBriefingOutputSchema with authorized and unauthorized sections', () => {
    const parsed = dailyBriefingOutputSchema.safeParse({
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      currency: 'NGN',
      generatedAt: '2026-05-01T00:00:00Z',
      orders: {
        authorized: true,
        scope: 'merchant_wide',
        totalCount: 12,
        unpaidCount: 3,
      },
      failedCheckouts: {
        authorized: true,
        scope: 'merchant_wide',
        count: 2,
        totalAtRisk: 45000,
      },
      revenue: { authorized: false, scope: 'merchant_wide' },
      lowStock: {
        authorized: true,
        scope: 'merchant_wide',
        count: 1,
        threshold: 5,
        sampleNames: ['Charger'],
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects negative totals in failedCheckoutListOutputSchema', () => {
    const invalid = failedCheckoutListOutputSchema.safeParse({
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      scope: 'merchant_wide',
      currency: 'NGN',
      items: [
        {
          orderId: '11111111-1111-4111-8111-111111111111',
          orderNumber: 'ORD-1',
          customerName: 'Ada',
          customerEmail: null,
          customerPhone: null,
          total: -10,
          amountPaid: 0,
          currency: 'NGN',
          paymentStatus: 'unpaid',
          shippingStatus: 'pending',
          createdAt: '2026-05-01T00:00:00Z',
        },
      ],
    });
    expect(invalid.success).toBe(false);
  });
});
