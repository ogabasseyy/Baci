import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  issueToken: vi.fn(),
}));

vi.mock('@/lib/chatwoot/merchant-inbox-request', () => ({
  resolveMerchantInboxRequest: mocks.resolve,
  merchantInboxJson: (body: unknown) => NextResponse.json(body),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-realtime', () => ({
  issueMerchantInboxRealtimeToken: mocks.issueToken,
}));

import { GET } from './route';

beforeEach(() => vi.clearAllMocks());

describe('GET /api/merchant/inbox/realtime-token', () => {
  it('returns auth error when unauthenticated', async () => {
    mocks.resolve.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const res = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/realtime-token'
      )
    );
    expect(res.status).toBe(401);
  });

  it('returns enabled:false when unconfigured and ticket when configured', async () => {
    mocks.resolve.mockResolvedValue({ ok: true, merchantId: 'm1' });
    mocks.issueToken.mockReturnValueOnce(null);
    const off = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/realtime-token'
      )
    );
    await expect(off.json()).resolves.toEqual({ enabled: false });

    mocks.issueToken.mockReturnValueOnce({
      wsUrl: 'wss://rt.example.test/ws',
      token: 'tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });
    const on = await GET(
      new NextRequest(
        'https://app.example.test/api/merchant/inbox/realtime-token'
      )
    );
    await expect(on.json()).resolves.toEqual({
      enabled: true,
      wsUrl: 'wss://rt.example.test/ws',
      token: 'tok',
      expiresAt: '2026-12-13T18:00:00Z',
    });
  });
});
