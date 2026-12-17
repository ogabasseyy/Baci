import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  csrf: vi.fn(),
  auth: vi.fn(),
  merchant: vi.fn(),
  access: vi.fn(),
  permission: vi.fn(),
  gate: vi.fn(),
  client: vi.fn(),
  feed: vi.fn(),
  pendingMappings: vi.fn(),
  from: vi.fn(),
  log: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.auth,
  getMerchantIdForApiUser: mocks.merchant,
  getUserAccess: mocks.access,
  hasPermission: mocks.permission,
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: mocks.gate,
}));
vi.mock('@/lib/jumia/client', async () => ({
  ...(await import('@/lib/jumia/jumia-api-error')),
  JumiaClient: { forIntegration: mocks.client },
}));
vi.mock('@/lib/jumia/feeds', () => ({ getFeedStatus: mocks.feed }));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: vi.fn(),
}));
vi.mock('./load-pending-feed-mappings', () => ({
  loadPendingFeedMappings: mocks.pendingMappings,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.log } }));

import { JumiaApiError } from '@/lib/jumia/client';
import {
  CURSOR,
  feed,
  item,
  mapping,
  mappingDatabase,
  TOKEN,
} from './feed-observation.test-support';
import { POST } from './route';

function database(rows: ReturnType<typeof mapping>[], failOnWrite?: number) {
  mocks.from.mockImplementation(mappingDatabase(rows, failOnWrite).from);
}

function request(id = '00000000-0000-4000-8000-000000000099') {
  return new NextRequest(
    `http://localhost/api/marketplace/jumia/products/feed-status?integrationId=${id}`,
    { method: 'POST' }
  );
}

describe('Jumia feed status route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.csrf.mockResolvedValue({ valid: true });
    mocks.auth.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { from: mocks.from },
    });
    mocks.merchant.mockResolvedValue('merchant-1');
    mocks.access.mockResolvedValue({ role: 'owner' });
    mocks.permission.mockReturnValue(true);
    mocks.gate.mockResolvedValue(null);
    mocks.client.mockResolvedValue({ shopId: 'shop-1', marketplaceKey: 'ng' });
    mocks.pendingMappings.mockResolvedValue({ mappings: [], error: null });
  });

  it.each([
    ['unauthenticated', 401, () => mocks.auth.mockResolvedValueOnce({})],
    [
      'CSRF invalid',
      403,
      () => mocks.csrf.mockResolvedValueOnce({ valid: false }),
    ],
    ['merchant missing', 404, () => mocks.merchant.mockResolvedValueOnce(null)],
    [
      'permission denied',
      403,
      () => mocks.permission.mockReturnValueOnce(false),
    ],
    [
      'feature denied',
      403,
      () =>
        mocks.gate.mockResolvedValueOnce(new Response(null, { status: 403 })),
    ],
  ] as const)('blocks a provider lookup when %s', async (_name, status, setup) => {
    setup();
    expect((await POST(request())).status).toBe(status);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.feed).not.toHaveBeenCalled();
  });

  it('rejects malformed integration ids before loading the client', async () => {
    expect((await POST(request('bad'))).status).toBe(400);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it('returns a safe 500 when the pending mapping read fails', async () => {
    mocks.pendingMappings.mockResolvedValueOnce({ error: { message: TOKEN } });
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Failed to load pending product feeds',
    });
    expect(mocks.feed).not.toHaveBeenCalled();
  });

  it('does not query Jumia for older ambiguous submissions that have no receipt', async () => {
    mocks.pendingMappings.mockResolvedValueOnce({
      mappings: [
        mapping({
          last_feed_id: null,
          sync_error: 'ambiguous_submission_requires_manual_resolution',
        }),
      ],
    });
    const response = await POST(request());
    expect(await response.json()).toMatchObject({
      checked: 0,
      manualResolutionRequired: [
        { mappingId: 'mapping-1', sellerSku: 'SKU-1' },
      ],
    });
    expect(mocks.feed).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each([
    ['completion with a product ID', 'COMPLETED', feed()],
    [
      'completion without a product ID',
      'UNVERIFIED',
      feed({ feedItems: [{ ...item, productSid: undefined }] }),
    ],
    [
      'rejection',
      'REJECTED',
      feed({ status: 'FAILED', failed: 1, completed: 0, feedItems: [] }),
    ],
    [
      'item rejection',
      'REJECTED',
      feed({
        failed: 1,
        completed: 0,
        feedItems: [{ ...item, status: 'REJECTED', errorMessage: TOKEN }],
      }),
    ],
    [
      'unknown status',
      'UNVERIFIED',
      feed({ status: TOKEN, total: 0, completed: 0, feedItems: [] }),
    ],
    ['partial completion', 'PARTIAL', feed({ total: 2, failed: 1 })],
    [
      'unmatched SKU',
      'UNVERIFIED',
      feed({ feedItems: [{ ...item, sellerSKU: 'other' }] }),
    ],
    ['mismatched feed SID', 'UNVERIFIED', feed({ feedSid: 'different' })],
  ] as const)('keeps the receipt and identity after %s', async (_case, observation, details) => {
    const row = mapping();
    database([row]);
    const before = { ...row };
    mocks.pendingMappings.mockResolvedValueOnce({ mappings: [before] });
    mocks.feed.mockResolvedValueOnce(details);

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(row).toEqual({
      ...before,
      last_synced_at: expect.not.stringMatching(CURSOR),
    });
    const body = await response.json();
    expect(body).toMatchObject({
      checked: 1,
      feeds: [{ feedId: 'feed-1', status: observation, held: 1 }],
    });
    expect(body).not.toHaveProperty('updated');
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it('does not touch stale or newly attached rows after the provider lookup', async () => {
    const snapshot = [
      mapping(),
      mapping({ id: 'moved-feed' }),
      mapping({ id: 'moved-merchant' }),
      mapping({ id: 'moved-destination' }),
      mapping({ id: 'synced' }),
    ];
    const stale = [
      mapping({ id: 'moved-feed', last_feed_id: 'new-feed' }),
      mapping({ id: 'moved-merchant', merchant_id: 'other-merchant' }),
      mapping({
        id: 'moved-destination',
        marketplace_key: 'different-marketplace',
      }),
      mapping({ id: 'synced', sync_status: 'synced' }),
      mapping({ id: 'newly-attached' }),
    ];
    const row = mapping();
    database([row, ...stale]);
    mocks.pendingMappings.mockResolvedValueOnce({ mappings: snapshot });
    mocks.feed.mockResolvedValueOnce(feed());

    const response = await POST(request());

    expect(stale.map((row) => row.last_synced_at)).toEqual([
      CURSOR,
      CURSOR,
      CURSOR,
      CURSOR,
      CURSOR,
    ]);
    expect(row.last_synced_at).not.toBe(CURSOR);
    expect(await response.json()).toMatchObject({ feeds: [{ held: 1 }] });
  });

  it('does not starve later feeds on the next bounded pass after failed lookups', async () => {
    const rows = Array.from({ length: 26 }, (_, index) =>
      mapping({
        id: `mapping-${index}`,
        last_feed_id: `feed-${String(index).padStart(2, '0')}`,
      })
    );
    database(rows);
    mocks.pendingMappings.mockImplementation(async () => ({
      mappings: rows.map((row) => ({ ...row })),
    }));
    mocks.feed.mockRejectedValue(new Error(TOKEN));
    mocks.feed.mockRejectedValueOnce(new JumiaApiError(404, TOKEN));

    const first = await POST(request());
    expect(await first.json()).toMatchObject({
      checked: 25,
      feeds: [
        { status: 'NOT_FOUND', held: 1 },
        ...Array.from({ length: 24 }, () => ({ status: 'ERROR', held: 1 })),
      ],
    });
    expect(rows[25]?.last_synced_at).toBe(CURSOR);
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(TOKEN);

    const second = await POST(request());
    expect((await second.json()).checked).toBe(25);
    expect(mocks.feed).toHaveBeenNthCalledWith(
      26,
      expect.anything(),
      'feed-25'
    );
    expect(rows[0]).toMatchObject({
      last_feed_id: 'feed-00',
      sync_status: 'pending',
    });
  });

  it('returns a safe 500 when the cursor cannot advance after a successful lookup', async () => {
    const row = mapping();
    database([row], 1);
    mocks.pendingMappings.mockResolvedValueOnce({ mappings: [{ ...row }] });
    mocks.feed.mockResolvedValueOnce(feed());

    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Failed to advance Jumia feed observation cursor',
    });
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(TOKEN);
  });
});
