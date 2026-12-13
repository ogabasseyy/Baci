import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  listPrior: vi.fn(),
}));

vi.mock('@/lib/chatwoot/merchant-inbox-request', () => ({
  resolveMerchantInboxRequest: mocks.resolve,
  merchantInboxError: (status: number, error: string, code: string) =>
    NextResponse.json({ error, code }, { status }),
  merchantInboxJson: (body: unknown) => NextResponse.json(body),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-extra-client', () => ({
  listContactPriorConversations: mocks.listPrior,
}));

import { GET } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ ok: true, binding: { inboxId: 20 } });
});

describe('GET /api/merchant/inbox/conversations/[conversationId]/history', () => {
  it('returns prior conversations and maps 404/400 cleanly', async () => {
    const bad = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/0/history'
      ),
      { params: Promise.resolve({ conversationId: '0' }) }
    );
    expect(bad.status).toBe(400);

    mocks.listPrior.mockResolvedValueOnce({
      ok: true,
      conversations: [{ id: 3 }],
    });
    const ok = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/history'
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ conversations: [{ id: 3 }] });

    mocks.listPrior.mockResolvedValueOnce({ ok: false, code: 'not_found' });
    const missing = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/history'
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(missing.status).toBe(404);
  });
});
