import { afterEach, expect, it, vi } from 'vitest';
import { reconcileJumiaWebStockFeed } from './web-stock-feed-reconcile';

type Ports = Parameters<typeof reconcileJumiaWebStockFeed>[0];
const NOW = 1_790_000_000_000;
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mappingA = {
  mappingId: id(9),
  sellerSku: '  Écran-新  ',
  id: id(11),
  stock: 0,
};
const mappingB = {
  mappingId: id(10),
  sellerSku: 'second',
  id: id(12),
  stock: 3,
};
const work = {
  state: 'accepted' as const,
  leaseId: id(1),
  batchId: id(2),
  attemptId: id(3),
  feedId: id(4),
  expiresAt: NOW + 60_000,
  scope: {
    merchantId: id(5),
    integrationId: id(6),
    shopId: id(7),
    environment: 'staging' as const,
    marketplaceKey: 'jumia-ng',
    connectionType: 'oauth' as const,
    grantRevision: '7',
  },
  mappings: [mappingA, mappingB],
};
const binding = {
  leaseId: work.leaseId,
  batchId: work.batchId,
  attemptId: work.attemptId,
  feedId: work.feedId,
};
const applied = {
  sellerSKU: mappingA.sellerSku,
  productSid: mappingA.id,
  status: 'COMPLETED',
};
const rejected = {
  sellerSKU: mappingB.sellerSku,
  productSid: mappingB.id,
  status: 'FAILED',
};
const feed = {
  feedSid: work.feedId,
  feedType: 'STOCK_UPDATE',
  status: 'COMPLETED',
  total: 2,
  completed: 1,
  failed: 1,
  feedItems: [rejected, applied],
};

function setup(body: unknown = feed, status = 200, hasContentRange = false) {
  const wall = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const mono = vi.spyOn(performance, 'now').mockReturnValue(0);
  const signal = new AbortController().signal;
  const consume = vi.fn(() => true);
  const ports = {
    loadAcceptedStockFeed: vi.fn<Ports['loadAcceptedStockFeed']>(
      async () => work
    ),
    reserveStockFeedRead: vi.fn<Ports['reserveStockFeedRead']>(async () => ({
      consume,
    })),
    readStockFeedOnce: vi.fn<Ports['readStockFeedOnce']>(async () => ({
      status,
      hasContentRange,
      body,
    })),
    recordStockFeedSettlement: vi.fn<Ports['recordStockFeedSettlement']>(
      async () => binding
    ),
  };
  return {
    wall,
    mono,
    signal,
    consume,
    ports,
    run: () => reconcileJumiaWebStockFeed(ports, signal),
  };
}
afterEach(() => vi.restoreAllMocks());

it('uses one quota charge and settles only the exact accepted feed and mapped variants', async () => {
  const job = setup();
  expect(await job.run()).toBe('settled');
  expect(job.consume).toHaveBeenCalledTimes(1);
  expect(job.ports.readStockFeedOnce).toHaveBeenCalledExactlyOnceWith(
    work,
    job.signal
  );
  expect(job.ports.recordStockFeedSettlement).toHaveBeenCalledExactlyOnceWith(
    work,
    [
      {
        mappingId: mappingA.mappingId,
        sellerSku: mappingA.sellerSku,
        productId: mappingA.id,
        stock: 0,
        outcome: 'applied',
      },
      {
        mappingId: mappingB.mappingId,
        sellerSku: mappingB.sellerSku,
        productId: mappingB.id,
        stock: 3,
        outcome: 'failed',
      },
    ],
    job.signal
  );
});

it.each([
  [404, false, feed],
  [206, false, feed],
  [200, true, feed],
  [200, false, { ...feed, feedSid: id(22) }],
  [200, false, { ...feed, feedType: 'PRICE_UPDATE' }],
  [200, false, { ...feed, status: 'IN_PROGRESS' }],
  [200, false, { ...feed, status: 'FAILED', feedItems: [] }],
  [200, false, { ...feed, feedItems: [applied] }],
  [200, false, { ...feed, feedItems: [applied, applied] }],
  [
    200,
    false,
    {
      ...feed,
      feedItems: [
        { ...applied, sellerSKU: mappingA.sellerSku.trim() },
        rejected,
      ],
    },
  ],
  [
    200,
    false,
    { ...feed, feedItems: [{ ...applied, productSid: mappingB.id }, rejected] },
  ],
  [
    200,
    false,
    { ...feed, feedItems: [applied, { ...rejected, productSid: undefined }] },
  ],
  [
    200,
    false,
    { ...feed, feedItems: [applied, { ...rejected, status: 'PENDING' }] },
  ],
  [200, false, { ...feed, completed: 2, failed: 0 }],
] as const)('holds an inconclusive provider result without mutating state (%#)', async (status, partial, body) => {
  const job = setup(body, status, partial);
  expect(await job.run()).toBe('held');
  expect(job.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it('does not read after quota denial or a lease expiry disguised by a wall rollback', async () => {
  const job = setup();
  job.ports.reserveStockFeedRead
    .mockResolvedValueOnce(null)
    .mockImplementationOnce(async () => {
      job.wall.mockReturnValue(NOW - 120_000);
      job.mono.mockReturnValue(60_000);
      return { consume: job.consume };
    });
  expect(await job.run()).toBe('held');
  expect(await job.run()).toBe('held');
  expect(job.consume).not.toHaveBeenCalled();
  expect(job.ports.readStockFeedOnce).not.toHaveBeenCalled();
});

it('rejects settlement acknowledgements for another attempt', async () => {
  const job = setup();
  job.ports.recordStockFeedSettlement.mockResolvedValue({
    ...binding,
    attemptId: id(28),
  });
  expect(await job.run()).toBe('held');
  expect(job.ports.readStockFeedOnce).toHaveBeenCalledTimes(1);
});
