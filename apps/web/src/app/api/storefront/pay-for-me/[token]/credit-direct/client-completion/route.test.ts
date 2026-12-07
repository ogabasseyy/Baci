import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockRpc = vi.fn();
const mockGetCurrentSlugForAlias = vi.fn();

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));

vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => 'test-secret-0123456789abcdef',
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: (...args: unknown[]) =>
    mockGetCurrentSlugForAlias(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
  }),
}));

import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

function makeRequest(body: unknown) {
  return new NextRequest(
    `http://localhost:3000/api/storefront/pay-for-me/${VALID_TOKEN}/credit-direct/client-completion`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

describe('POST /api/storefront/pay-for-me/[token]/credit-direct/client-completion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    mockGetCurrentSlugForAlias.mockResolvedValue(null);
  });

  it('rejects requests failing CSRF protection with 403', async () => {
    mockCheckCsrfProtection.mockResolvedValue({ valid: false });
    const res = await POST(
      makeRequest({
        merchant_slug: 'ogabassey',
        sessionId: 'cd_sess_123',
      }),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects malformed tokens with 404 and missing references with 400', async () => {
    const badTokenRes = await POST(
      makeRequest({
        merchant_slug: 'ogabassey',
        sessionId: 'cd_sess_123',
      }),
      { params: Promise.resolve({ token: 'short' }) }
    );
    expect(badTokenRes.status).toBe(404);

    const missingRefRes = await POST(
      makeRequest({ merchant_slug: 'ogabassey' }),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(missingRefRes.status).toBe(400);
  });

  it('records Credit Direct SDK completion evidence via token-bound RPC', async () => {
    mockRpc.mockResolvedValue({
      data: { status: 'pending_confirmation' },
      error: null,
    });

    const res = await POST(
      makeRequest({
        merchant_slug: 'Ogabassey',
        sessionId: 'cd_sess_123',
        checkoutTransactionId: 'cd_tx_999',
      }),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      status: 'pending_confirmation',
      success: true,
    });
    expect(mockRpc).toHaveBeenCalledWith(
      'record_pay_for_me_credit_direct_client_completion',
      {
        p_merchant_slug: 'ogabassey',
        p_token: VALID_TOKEN,
        p_checkout_transaction_id: 'cd_tx_999',
        p_session_id: 'cd_sess_123',
        p_server_proof: expect.objectContaining({
          version: 'pay-for-me-cd-complete:v1',
          scope: 'pay_for_me_credit_direct_client_completion',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }
    );
  });

  it('maps reference_mismatch RPC error to 409', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'reference_mismatch', code: 'P0001' },
    });

    const res = await POST(
      makeRequest({
        merchant_slug: 'ogabassey',
        sessionId: 'cd_sess_wrong',
      }),
      { params: Promise.resolve({ token: VALID_TOKEN }) }
    );
    expect(res.status).toBe(409);
  });
});
