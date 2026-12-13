import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  waitingCount: vi.fn(),
}));

vi.mock('@/lib/chatwoot/merchant-inbox-request', () => ({
  resolveMerchantInboxRequest: mocks.resolve,
  merchantInboxError: (status: number, error: string, code: string) =>
    NextResponse.json({ error, code }, { status }),
  merchantInboxJson: (body: unknown) => NextResponse.json(body),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-extra-client', () => ({
  getMerchantInboxWaitingCount: mocks.waitingCount,
}));

import { GET } from './route';

beforeEach(() => vi.clearAllMocks());

describe('GET /api/merchant/inbox/waiting-count', () => {
  it('returns waiting count and maps provider outages to 503', async () => {
    mocks.resolve.mockResolvedValue({ ok: true, binding: { inboxId: 20 } });
    mocks.waitingCount.mockResolvedValueOnce({
      ok: true,
      count: 4,
      hasMore: false,
    });
    const okRes = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/waiting-count'
      )
    );
    expect(okRes.status).toBe(200);
    await expect(okRes.json()).resolves.toEqual({ count: 4, hasMore: false });

    mocks.waitingCount.mockResolvedValueOnce({
      ok: false,
      code: 'unavailable',
    });
    const errRes = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/waiting-count'
      )
    );
    expect(errRes.status).toBe(503);
  });
});
