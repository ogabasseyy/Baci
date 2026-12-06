import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const rpcMock = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ rpc: rpcMock }),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/credit-direct', () => ({
  generateSessionId: () => 'cd_sess_123456',
  getPrivateKey: () => 'priv_key',
  getPublicKey: () => 'pub_key',
  isLiveMode: () => true,
  signTransaction: () => 'hmac_sig_hex',
}));

import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('POST /api/storefront/pay-for-me/[token]/credit-direct/sign', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
  });

  it('rejects requests failing CSRF protection with 403', async () => {
    mockCheckCsrfProtection.mockResolvedValueOnce({ valid: false });
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/credit-direct/sign`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_email: 'friend@example.com',
        }),
      }
    );

    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(403);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('issues token, signs server-derived amount for payer email, and links session', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            order_id: 'ord-1',
            merchant_id: 'mer-1',
            checkout_token: 'tok-cap-1',
            signed_amount: 150000,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/credit-direct/sign`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_email: 'friend@example.com',
        }),
      }
    );

    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      signature: 'hmac_sig_hex',
      publicKey: 'pub_key',
      sessionId: 'cd_sess_123456',
      isLive: true,
      amount: 150000,
      orderId: 'ord-1',
    });
    expect(rpcMock).toHaveBeenCalledWith('set_credit_direct_session', {
      p_checkout_token: 'tok-cap-1',
      p_order_id: 'ord-1',
      p_merchant_id: 'mer-1',
      p_session_id: 'cd_sess_123456',
      p_signed_amount: 150000,
    });
  });
});
