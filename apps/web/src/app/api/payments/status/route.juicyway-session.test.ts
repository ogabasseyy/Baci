import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/env', () => ({
  getSupabaseUrl: () => 'https://test.supabase.co',
  getSupabaseAnonKey: () => 'test-anon-key',
  getSupabaseServiceRoleKey: () => 'test-service-role-key',
  getRootDomain: () => 'localhost',
}));

const mockVerifyJuicywayPayment = vi.fn();
const mockGetJuicywaySession = vi.fn();
const mockGetJuicywayPayment = vi.fn();

vi.mock('@/lib/juicyway', () => ({
  verifyPayment: (...args: unknown[]) => mockVerifyJuicywayPayment(...args),
  getPaymentSession: (...args: unknown[]) => mockGetJuicywaySession(...args),
  getPayment: (...args: unknown[]) => mockGetJuicywayPayment(...args),
  extractCryptoAddress: () => null,
}));

vi.mock('@/lib/paystack', () => ({
  verifyTransaction: vi.fn(),
}));

import { GET } from './route';

describe('GET /api/payments/status Juicyway session forwarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('forwards distinct session_id alongside payment_id for session-first verification', async () => {
    mockVerifyJuicywayPayment.mockResolvedValue({
      success: true,
      data: {
        status: 'pending',
        payment: {
          id: 'pay_distinct',
          amount: 18827,
          currency: 'USDT',
          reference: 'ref_distinct',
        },
      },
    });

    const url = new URL('http://localhost:3000/api/payments/status');
    url.searchParams.set('gateway', 'juicyway');
    url.searchParams.set('payment_id', 'pay_distinct');
    url.searchParams.set('session_id', 'sess_distinct');

    const response = await GET(new NextRequest(url.toString()));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(mockVerifyJuicywayPayment).toHaveBeenCalledWith(
      'pay_distinct',
      'sess_distinct'
    );
  });
});
