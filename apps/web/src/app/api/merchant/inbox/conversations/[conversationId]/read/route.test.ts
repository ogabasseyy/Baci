import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  csrf: vi.fn(),
  resolve: vi.fn(),
  markRead: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/chatwoot/merchant-inbox-request', () => ({
  resolveMerchantInboxRequest: mocks.resolve,
  merchantInboxError: (status: number, error: string, code: string) =>
    NextResponse.json({ error, code }, { status }),
  merchantInboxJson: (body: unknown) => NextResponse.json(body),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-extra-client', () => ({
  markMerchantInboxConversationRead: mocks.markRead,
}));
vi.mock('@/lib/chatwoot/merchant-inbox-realtime', () => ({
  scheduleMerchantInboxRealtimeNotify: mocks.notify,
}));

import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.csrf.mockResolvedValue({ valid: true });
  mocks.resolve.mockResolvedValue({
    ok: true,
    merchantId: 'm1',
    binding: { merchantId: 'm1', inboxId: 20 },
  });
  mocks.markRead.mockResolvedValue({ ok: true });
});

describe('POST /api/merchant/inbox/conversations/[conversationId]/read', () => {
  it('enforces CSRF before auth and validates conversationId', async () => {
    mocks.csrf.mockResolvedValueOnce({ valid: false });
    const forbidden = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/read',
        { method: 'POST' }
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(forbidden.status).toBe(403);
    expect(mocks.resolve).not.toHaveBeenCalled();

    const invalid = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/abc/read',
        { method: 'POST' }
      ),
      { params: Promise.resolve({ conversationId: 'abc' }) }
    );
    expect(invalid.status).toBe(400);
  });

  it('marks conversation read and schedules realtime wakeup', async () => {
    const res = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/read',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ownershipToken: 'proof-7' }),
        }
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(res.status).toBe(200);
    expect(mocks.markRead).toHaveBeenCalledWith(
      { merchantId: 'm1', inboxId: 20 },
      { conversationId: 7, ownershipToken: 'proof-7' }
    );
    expect(mocks.notify).toHaveBeenCalledWith({
      merchantId: 'm1',
      conversationId: 7,
      kind: 'update',
    });
  });

  it('accepts an absent body and rejects malformed or oversized bodies before changing state', async () => {
    const emptyRes = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/read',
        { method: 'POST' }
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(emptyRes.status).toBe(200);
    expect(mocks.markRead).toHaveBeenCalledTimes(1);

    mocks.markRead.mockClear();
    const malformed = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/read',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{broken',
        }
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(malformed.status).toBe(400);
    expect(mocks.markRead).not.toHaveBeenCalled();

    const oversized = await POST(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/conversations/7/read',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ownershipToken: 'a'.repeat(20_000) }),
        }
      ),
      { params: Promise.resolve({ conversationId: '7' }) }
    );
    expect(oversized.status).toBe(400);
    expect(mocks.markRead).not.toHaveBeenCalled();
  });
});
