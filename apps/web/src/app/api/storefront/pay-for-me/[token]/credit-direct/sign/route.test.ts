import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockGetPrivateKey = vi.fn();
const mockGetPublicKey = vi.fn();
const rpcMock = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => 'test_service_role_secret_0123456789',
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
  getPrivateKey: () => mockGetPrivateKey(),
  getPublicKey: () => mockGetPublicKey(),
  isLiveMode: () => true,
  signTransaction: () => 'hmac_sig_hex',
}));

import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('POST /api/storefront/pay-for-me/[token]/credit-direct/sign', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    mockGetPrivateKey.mockReturnValue('priv_key');
    mockGetPublicKey.mockReturnValue('pub_key');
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

  it('fails closed before calling any RPC when Credit Direct keys are missing', async () => {
    mockGetPrivateKey.mockImplementationOnce(() => {
      throw new Error('Missing Credit Direct private key');
    });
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
    expect(res.status).toBe(500);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('atomically activates Credit Direct with server proof in a single RPC and signs amount for payer email', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-1',
          merchant_id: 'mer-1',
          checkout_token: null,
          signed_amount: 150000,
          resumed: false,
          active_session_id: 'cd_sess_123456',
        },
      ],
      error: null,
    });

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
      payerEmail: 'friend@example.com',
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith(
      'issue_pay_for_me_credit_direct_token',
      {
        p_merchant_slug: 'ogabassey',
        p_token: VALID_TOKEN,
        p_session_id: 'cd_sess_123456',
        p_payer_email: 'friend@example.com',
        p_server_proof: expect.objectContaining({
          version: 'pay-for-me-cd:v1',
          scope: 'pay_for_me_credit_direct_session',
          issued_at: expect.any(String),
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }
    );
  });

  it('re-signs the active session without calling set_credit_direct_session when resuming', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          order_id: 'ord-1',
          merchant_id: 'mer-1',
          checkout_token: null,
          signed_amount: 150000,
          resumed: true,
          active_session_id: 'cd_existing_777',
        },
      ],
      error: null,
    });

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
      sessionId: 'cd_existing_777',
      isLive: true,
      amount: 150000,
      orderId: 'ord-1',
      payerEmail: 'friend@example.com',
      resumed: true,
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('returns 409 when a different email attempts to start a second Credit Direct session', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'credit_direct_session_owner_mismatch' },
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/credit-direct/sign`,
      {
        method: 'POST',
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          payer_email: 'other@example.com',
        }),
      }
    );

    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'CREDIT_DIRECT_IN_PROGRESS',
    });
  });
});
