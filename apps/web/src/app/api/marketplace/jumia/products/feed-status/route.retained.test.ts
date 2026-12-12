import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const mocks = vi.hoisted(() => ({
  csrf: vi.fn(),
  auth: vi.fn(),
  merchant: vi.fn(),
  access: vi.fn(),
  permission: vi.fn(),
  gate: vi.fn(),
  client: vi.fn(),
  bind: vi.fn(),
  feed: vi.fn(),
  pendingMappings: vi.fn(),
  from: vi.fn(),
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
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: mocks.client },
  JumiaApiError: class JumiaApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  jumiaErrorResponse: vi.fn(() =>
    Response.json({ error: 'Jumia error' }, { status: 502 })
  ),
}));
vi.mock('@/lib/jumia/feeds', () => ({ getFeedStatus: mocks.feed }));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mocks.bind,
}));
vi.mock('./load-pending-feed-mappings', () => ({
  loadPendingFeedMappings: mocks.pendingMappings,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { POST } from './route';

function request() {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/feed-status?integrationId=00000000-0000-4000-8000-000000000099',
    { method: 'POST' }
  );
}

function mappingUpdate(update: (...args: unknown[]) => void) {
  return (...args: unknown[]) => {
    update(...args);
    const resolved = Promise.resolve({
      data: { id: 'mapping-1' },
      error: null,
    });
    const builder = Object.assign(resolved, {
      eq: vi.fn(),
      in: vi.fn(),
      is: vi.fn(),
      select: vi.fn(),
      maybeSingle: vi.fn(() => resolved),
    });
    builder.eq.mockReturnValue(builder);
    builder.in.mockReturnValue(builder);
    builder.is.mockReturnValue(builder);
    builder.select.mockReturnValue(builder);
    return builder;
  };
}

describe('retained Jumia feed status route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.csrf.mockResolvedValue({ valid: true });
    mocks.auth.mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: { from: mocks.from },
    });
    mocks.merchant.mockResolvedValue('merchant-1');
    mocks.access.mockResolvedValue({
      merchantId: 'merchant-1',
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: {},
    });
    mocks.permission.mockReturnValue(true);
    mocks.gate.mockResolvedValue(null);
    mocks.client.mockResolvedValue({
      shopId: 'shop-1',
      marketplaceKey: 'default',
    });
    mocks.pendingMappings.mockResolvedValue({ mappings: [], error: null });
  });

  it('returns unavailable without advancing feed mappings when lookup admission is denied', async () => {
    const client = { shopId: 'shop-1', marketplaceKey: 'default' };
    const incoming = request();
    mocks.client.mockResolvedValue(client);
    mocks.pendingMappings.mockResolvedValue({
      mappings: [
        { id: 'mapping-1', last_feed_id: 'feed-1', jumia_seller_sku: 'SKU-1' },
      ],
      error: null,
    });
    mocks.feed.mockResolvedValue({
      status: 'pending',
      completed: 0,
      failed: 0,
      feedItems: [],
    });
    const update = vi.fn();
    mocks.from.mockReturnValue({ update: mappingUpdate(update) });
    mocks.bind.mockImplementationOnce(() => {
      mocks.feed.mockRejectedValueOnce(
        new JumiaRetainedTransportError({
          phase: 'not-sent',
          reason: 'admission',
        })
      );
      return true;
    });

    const response = await POST(incoming);

    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('success');
    expect(mocks.bind).toHaveBeenCalledWith(
      client,
      'product-feed-status',
      incoming.signal
    );
    expect(mocks.feed).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps a real retained provider 404 pending for manual resolution', async () => {
    mocks.pendingMappings.mockResolvedValue({
      mappings: [
        { id: 'mapping-1', last_feed_id: 'feed-1', jumia_seller_sku: 'SKU-1' },
      ],
      error: null,
    });
    mocks.feed.mockRejectedValueOnce(
      new JumiaRetainedTransportError(
        { phase: 'attempted', reason: 'upstream' },
        404
      )
    );
    const update = vi.fn();
    mocks.from.mockReturnValue({ update: mappingUpdate(update) });

    const response = await POST(request());

    expect(await response.json()).toMatchObject({
      failed: 0,
      feeds: [{ feedId: 'feed-1', status: 'NOT_FOUND' }],
      manualResolutionRequired: [
        { mappingId: 'mapping-1', sellerSku: 'SKU-1' },
      ],
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_status: 'pending',
        last_feed_id: null,
      })
    );
  });
});
