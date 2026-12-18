import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveAuthMock, rejectApprovalMock } = vi.hoisted(() => ({
  resolveAuthMock: vi.fn(),
  rejectApprovalMock: vi.fn(),
}));

vi.mock('@/lib/merchant-agent/auth-context', () => ({
  resolveMerchantAgentAuthContext: resolveAuthMock,
}));

vi.mock('@/lib/merchant-agent/approval-engine', () => ({
  rejectMerchantAgentApproval: rejectApprovalMock,
}));

import { POST } from './route';

const APPROVAL_ID = '22222222-2222-4222-8222-222222222222';
const MOCK_CTX = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '11111111-1111-4111-8111-111111111111',
};

describe('POST /api/merchant/agent/approvals/[approvalId]/reject', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthMock.mockResolvedValue({ ok: true, context: MOCK_CTX });
  });

  it('passes through auth/CSRF failures', async () => {
    resolveAuthMock.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    });
    const res = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/reject`,
        { method: 'POST' }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(res.status).toBe(403);
    expect(rejectApprovalMock).not.toHaveBeenCalled();
  });

  it('returns 400 for non-UUID approvalId', async () => {
    const res = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/approvals/bad-id/reject',
        { method: 'POST' }
      ),
      { params: Promise.resolve({ approvalId: 'bad-id' }) }
    );
    expect(res.status).toBe(400);
    expect(rejectApprovalMock).not.toHaveBeenCalled();
  });

  it('returns 200 on rejection and forwards conflict status', async () => {
    rejectApprovalMock.mockResolvedValueOnce({
      status: 200,
      body: { outcome: 'rejected' },
    });
    const okRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/reject`,
        { method: 'POST' }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(okRes.status).toBe(200);
    expect(rejectApprovalMock).toHaveBeenCalledWith(MOCK_CTX, APPROVAL_ID);

    rejectApprovalMock.mockResolvedValueOnce({
      status: 409,
      body: { outcome: 'already_finalized' },
    });
    const conflictRes = await POST(
      new NextRequest(
        `http://localhost/api/merchant/agent/approvals/${APPROVAL_ID}/reject`,
        { method: 'POST' }
      ),
      { params: Promise.resolve({ approvalId: APPROVAL_ID }) }
    );
    expect(conflictRes.status).toBe(409);
  });
});
