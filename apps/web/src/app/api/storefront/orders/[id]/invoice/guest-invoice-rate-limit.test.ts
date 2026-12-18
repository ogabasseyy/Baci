import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMemoryRateLimitStore } from '@/lib/rate-limit-memory';
import { checkGuestInvoiceRateLimit } from './guest-invoice-rate-limit';

vi.mock('@/lib/redis', () => ({
  getRedis: () => null,
}));

describe('checkGuestInvoiceRateLimit', () => {
  beforeEach(() => {
    resetMemoryRateLimitStore();
  });

  it('allows up to 5 requests per minute per order and denies the 6th', async () => {
    const request = new NextRequest(
      'https://ogabassey.com/api/storefront/orders/order-1/invoice',
      { headers: { 'x-forwarded-for': '203.0.113.10' } }
    );

    for (let i = 0; i < 5; i++) {
      const result = await checkGuestInvoiceRateLimit(request, 'order-1');
      expect(result.allowed).toBe(true);
    }

    const sixth = await checkGuestInvoiceRateLimit(request, 'order-1');
    expect(sixth.allowed).toBe(false);
    expect(sixth.remaining).toBe(0);

    const differentOrder = await checkGuestInvoiceRateLimit(request, 'order-2');
    expect(differentOrder.allowed).toBe(true);
  });
});
