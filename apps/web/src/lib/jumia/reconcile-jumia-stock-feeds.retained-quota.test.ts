import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from './jumia-retained-transport';
import type { JumiaStockMapping } from './load-jumia-stock-mappings';

const mockGetFeedStatus = vi.fn();
const mockUpdate = vi.fn();

vi.mock('@/lib/jumia/feeds', () => ({
  getFeedStatus: (...args: unknown[]) => mockGetFeedStatus(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { reconcileJumiaStockFeeds } = await import(
  './reconcile-jumia-stock-feeds'
);

function mapping(overrides: Partial<JumiaStockMapping>): JumiaStockMapping {
  return {
    id: 'mapping-1',
    product_id: 'product-1',
    variant_id: null,
    jumia_seller_sku: 'SKU-1',
    jumia_product_id: 'jumia-1',
    baci_stock_at_last_sync: 5,
    last_feed_id: 'feed-1',
    ...overrides,
  };
}

function feed(overrides: Record<string, unknown> = {}) {
  return {
    feedSid: 'feed-1',
    status: 'completed',
    feedType: 'stock',
    feedSource: 'api',
    total: 1,
    completed: 1,
    failed: 0,
    createdBy: { sid: 'u', name: 'u', email: 'u@example.com' },
    feedItems: [],
    ...overrides,
  };
}

function supabase() {
  return {
    from: vi.fn(() => ({
      update: (...updateArgs: unknown[]) => {
        const chain: {
          eq: (...args: unknown[]) => unknown;
          select: (...args: unknown[]) => unknown;
          maybeSingle: (...args: unknown[]) => unknown;
        } = {
          eq: () => chain,
          select: () => chain,
          maybeSingle: () => mockUpdate(...updateArgs),
        };
        return chain;
      },
    })),
  } as never;
}

describe('reconcileJumiaStockFeeds with retained quota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetFeedStatus.mockReset();
    mockUpdate.mockResolvedValue({ data: { id: 'mapping-1' }, error: null });
  });

  it('stops reconciliation without touching any cursors when a retained lookup is locally denied', async () => {
    const mappings = [
      mapping({}),
      mapping({ id: 'mapping-2', last_feed_id: 'feed-2' }),
    ];
    const denied = new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'admission',
    });
    mockGetFeedStatus
      .mockRejectedValueOnce(denied)
      .mockResolvedValueOnce(feed());

    await expect(
      reconcileJumiaStockFeeds(supabase(), {} as never, { mappings })
    ).rejects.toBe(denied);

    expect(mockGetFeedStatus).toHaveBeenCalledOnce();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mappings[0]).toMatchObject({
      last_feed_id: 'feed-1',
      baci_stock_at_last_sync: 5,
    });
  });

  it('resets the stock cursor on an actual retained 404, not on admission denial', async () => {
    const mappings = [mapping({})];
    mockGetFeedStatus.mockRejectedValueOnce(
      new JumiaRetainedTransportError(
        { phase: 'attempted', reason: 'upstream' },
        404
      )
    );

    const result = await reconcileJumiaStockFeeds(supabase(), {} as never, {
      mappings,
    });

    expect(result.cursorsReset).toBe(1);
    expect(mappings[0]).toMatchObject({
      last_feed_id: null,
      baci_stock_at_last_sync: null,
    });
  });
});
