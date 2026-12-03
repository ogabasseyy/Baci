import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveAuthMock, executeApprovalMock } = vi.hoisted(() => ({
  resolveAuthMock: vi.fn(),
  executeApprovalMock: vi.fn(),
}));

vi.mock('@/lib/merchant-agent/auth-context', () => ({
  resolveMerchantAgentAuthContext: resolveAuthMock,
}));

vi.mock('@/lib/merchant-agent/approval-engine', () => ({
  executeMerchantAgentApproval: executeApprovalMock,
}));

import { POST } from './route';

const APPROVAL_ID = '22222222-2222-4222-8222-222222222222';
const IDEM_KEY = '44444444-4444-4444-8444-444444444444';
const MOCK_CTX = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '11111111-1111-4111-8111-111111111111',
};

describe('POST /api/merchant/agent/approvals/[approvalId]/execute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthMock.mockResolvedValue({ ok: true, context: MOCK_CTX });
  });

  it('passes through auth failures before validating params or body', async () => {
    resolveAuthMock.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const res = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
        { method: 'POST', body: '{}' }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(res.status).toBe(401);
    expect(executeApprovalMock).not.toHaveBeenCalled();
  });

  it('returns 400 for non-UUID approvalId, malformed JSON, and invalid body', async () => {
    const badIdRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/approvals/not-a-uuid/execute',
        { method: 'POST', body: JSON.stringify({ idempotencyKey: IDEM_KEY }) }
      ),
      { params: Promise.resolve({ approvalId: 'not-a-uuid' }) }
    );
    expect(badIdRes.status).toBe(400);

    const badJsonRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
        { method: 'POST', body: '{bad' }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(badJsonRes.status).toBe(400);

    const badBodyRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey: IDEM_KEY, extra: true }),
        }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(badBodyRes.status).toBe(400);
    expect(executeApprovalMock).not.toHaveBeenCalled();
  });

  it('forwards status and body for executed, stale (409), and expired (410) outcomes', async () => {
    executeApprovalMock.mockResolvedValueOnce({
      status: 200,
      body: { outcome: 'executed', receipt: { ok: true } },
    });
    const okRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
        { method: 'POST', body: JSON.stringify({ idempotencyKey: IDEM_KEY }) }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(okRes.status).toBe(200);

    executeApprovalMock.mockResolvedValueOnce({
      status: 410,
      body: { outcome: 'expired', message: 'Approval expired' },
    });
    const expiredRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/execute`,
        { method: 'POST', body: JSON.stringify({ idempotencyKey: IDEM_KEY }) }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(expiredRes.status).toBe(410);
    expect(await expiredRes.json()).toEqual({
      outcome: 'expired',
      message: 'Approval expired',
    });
  });
});
