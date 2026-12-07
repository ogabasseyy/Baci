import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  authenticateMock,
  getMerchantMock,
  csrfMock,
  rateLimitMock,
  executeApprovalMock,
} = vi.hoisted(() => ({
  authenticateMock: vi.fn(),
  getMerchantMock: vi.fn(),
  csrfMock: vi.fn(),
  rateLimitMock: vi.fn(),
  executeApprovalMock: vi.fn(),
}));

vi.mock('@/lib/api-auth', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth');
  return {
    ...actual,
    authenticateApiRequest: authenticateMock,
  };
});

vi.mock('@/lib/get-merchant-for-api-request', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/get-merchant-for-api-request')
  >('@/lib/get-merchant-for-api-request');
  return {
    ...actual,
    getMerchantForApiRequest: getMerchantMock,
  };
});

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: csrfMock,
}));

vi.mock('@/lib/merchant-agent/rate-limit', () => ({
  checkMerchantAgentRateLimit: rateLimitMock,
}));

vi.mock('@/lib/merchant-agent/approval-engine', () => ({
  executeMerchantAgentApproval: executeApprovalMock,
  rejectMerchantAgentApproval: vi.fn(async () => ({
    status: 200,
    body: { outcome: 'rejected' },
  })),
}));

import { POST as executePost } from './approvals/[approvalId]/execute/route';
import { GET as agentGet, POST as agentPost } from './route';

const PILOT_MERCHANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APPROVAL_ID = '22222222-2222-4222-8222-222222222222';
const IDEM_KEY = '44444444-4444-4444-8444-444444444444';

function makeSupabaseStub() {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { payout_currency: 'NGN' },
            error: null,
          }),
        }),
      }),
    }),
  };
}

describe('Merchant Agent API route gates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MERCHANT_AGENT_PILOT_ENABLED', 'true');
    vi.stubEnv('MERCHANT_AGENT_PILOT_MERCHANT_IDS', PILOT_MERCHANT);
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
    authenticateMock.mockResolvedValue({
      user: { id: '11111111-1111-4111-8111-111111111111' },
      error: null,
      supabase: makeSupabaseStub(),
    });
    getMerchantMock.mockResolvedValue({
      merchantId: PILOT_MERCHANT,
      merchantSlug: 'pilot-store',
      businessName: 'Pilot Store',
      staffAccess: {
        isOwner: true,
        isStaff: false,
        role: null,
        permissions: { full_access: { all: true } },
      },
    });
    csrfMock.mockResolvedValue({ valid: true });
    rateLimitMock.mockResolvedValue({
      allowed: true,
      limit: 25,
      remaining: 24,
      resetTime: Date.now() + 60_000,
    });
    executeApprovalMock.mockResolvedValue({
      status: 200,
      body: { outcome: 'executed', receipt: { ok: true } },
    });
  });

  it('returns 404 when web pilot flag is disabled', async () => {
    vi.stubEnv('MERCHANT_AGENT_PILOT_ENABLED', 'false');
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
      body: JSON.stringify({ messages: [] }),
    });

    const res = await agentPost(req);
    expect(res.status).toBe(404);
  });

  it('enforces CSRF on cookie requests while allowing Bearer mobile requests', async () => {
    csrfMock.mockResolvedValueOnce({ valid: false });
    const cookieReq = new NextRequest(
      `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
      {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey: IDEM_KEY }),
      }
    );
    const cookieRes = await executePost(cookieReq, {
      params: Promise.resolve({ approvalId: APPROVAL_ID }),
    });
    expect(cookieRes.status).toBe(403);

    const bearerReq = new NextRequest(
      `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer mobile-jwt' },
        body: JSON.stringify({ idempotencyKey: IDEM_KEY }),
      }
    );
    const bearerRes = await executePost(bearerReq, {
      params: Promise.resolve({ approvalId: APPROVAL_ID }),
    });
    expect(bearerRes.status).toBe(200);
    expect(executeApprovalMock).toHaveBeenCalledTimes(1);
  });

  it('rejects altered execution arguments (strict idempotencyKey-only body)', async () => {
    const req = new NextRequest(
      `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer mobile-jwt' },
        body: JSON.stringify({ idempotencyKey: IDEM_KEY, newPrice: 1 }),
      }
    );
    const res = await executePost(req, {
      params: Promise.resolve({ approvalId: APPROVAL_ID }),
    });
    expect(res.status).toBe(400);
    expect(executeApprovalMock).not.toHaveBeenCalled();
  });

  it('returns 503 when OPENAI_API_KEY is missing even if Google key is set', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    vi.stubEnv('GOOGLE_GENAI_API_KEY', 'google-ignored');
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
      headers: { Authorization: 'Bearer mobile-jwt' },
      body: JSON.stringify({
        messages: [
          {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'text', text: 'Show my orders' }],
          },
        ],
        screenContext: { surface: 'mobile-admin', screen: 'home' },
      }),
    });

    const res = await agentPost(req);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('AI_UNAVAILABLE');
  });

  it('sets Expo-compatible streaming headers on mobile requests', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai');
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
      headers: { Authorization: 'Bearer mobile-jwt' },
      body: JSON.stringify({
        messages: [
          {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'text', text: 'Show my orders' }],
          },
        ],
        screenContext: { surface: 'mobile-admin', screen: 'home' },
      }),
    });

    const res = await agentPost(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-encoding')).toBe('none');
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    await res.body?.cancel();
  });

  it('exposes merchant-scoped pilot entitlement via GET without consuming chat rate limits', async () => {
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'GET',
      headers: { Authorization: 'Bearer mobile-jwt' },
    });
    const res = await agentGet(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      enabled: true,
      merchantId: PILOT_MERCHANT,
    });
    expect(rateLimitMock).not.toHaveBeenCalled();

    getMerchantMock.mockResolvedValueOnce({
      merchantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      merchantSlug: 'non-pilot',
      businessName: 'Non Pilot',
      staffAccess: {
        isOwner: true,
        isStaff: false,
        role: null,
        permissions: { full_access: { all: true } },
      },
    });
    const deniedRes = await agentGet(
      new NextRequest('http://localhost/api/merchant/agent', {
        method: 'GET',
        headers: { Authorization: 'Bearer mobile-jwt' },
      })
    );
    expect(deniedRes.status).toBe(404);
  });

  it('rejects oversized text parts, excessive part counts, and invalid file attachments', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai');

    const longTextRes = await agentPost(
      new NextRequest('http://localhost/api/merchant/agent', {
        method: 'POST',
        headers: { Authorization: 'Bearer mobile-jwt' },
        body: JSON.stringify({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: 'x'.repeat(8_001) }],
            },
          ],
        }),
      })
    );
    expect(longTextRes.status).toBe(400);

    const tooManyPartsRes = await agentPost(
      new NextRequest('http://localhost/api/merchant/agent', {
        method: 'POST',
        headers: { Authorization: 'Bearer mobile-jwt' },
        body: JSON.stringify({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: Array.from({ length: 17 }, () => ({
                type: 'text',
                text: 'hi',
              })),
            },
          ],
        }),
      })
    );
    expect(tooManyPartsRes.status).toBe(400);

    const badMimeRes = await agentPost(
      new NextRequest('http://localhost/api/merchant/agent', {
        method: 'POST',
        headers: { Authorization: 'Bearer mobile-jwt' },
        body: JSON.stringify({
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [
                {
                  type: 'file',
                  mediaType: 'application/pdf',
                  url: 'data:application/pdf;base64,AAAA',
                },
              ],
            },
          ],
        }),
      })
    );
    expect(badMimeRes.status).toBe(400);
  });
});
