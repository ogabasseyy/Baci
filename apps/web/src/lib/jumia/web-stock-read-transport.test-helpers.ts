import { vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { reconcileJumiaWebStockFeed } from './web-stock-feed-reconcile';
import { createJumiaWebStockReadTransport } from './web-stock-read-transport';

type Ports = Parameters<typeof reconcileJumiaWebStockFeed>[0];
type Work = NonNullable<Awaited<ReturnType<Ports['loadAcceptedStockFeed']>>>;
type LoadCredential = Parameters<
  typeof createJumiaWebStockReadTransport
>[0]['loadCredential'];
type Credential = NonNullable<Awaited<ReturnType<LoadCredential>>>;
const reserve = vi.mocked(reserveJumiaRequestSlot);
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const NOW = 1_790_000_000_000;
const id = (part: string) =>
  `20000000-0000-4000-8000-${part.padStart(12, '0')}`;
const feedId = id('abcd');
const receipt = {
  attemptId: id('1'),
  batchId: id('2'),
  feedId,
  leaseId: id('3'),
};
const mapping = {
  mappingId: id('8'),
  id: id('9'),
  sellerSku: 'stock-1',
  stock: 0,
};
const work: Work = {
  ...receipt,
  expiresAt: NOW + 60_000,
  state: 'accepted',
  scope: {
    merchantId: id('4'),
    integrationId: id('5'),
    shopId: id('6'),
    environment: 'staging',
    marketplaceKey: 'jumia-ng',
    connectionType: 'oauth',
    grantRevision: '7',
  },
  mappings: [mapping],
};
const feed = {
  feedSid: feedId,
  feedType: 'STOCK_UPDATE',
  status: 'COMPLETED',
  total: 1,
  completed: 1,
  failed: 0,
  feedItems: [
    {
      sellerSKU: mapping.sellerSku,
      productSid: mapping.id,
      status: 'COMPLETED',
    },
  ],
};

function setup(
  options: { work?: Work; credential?: Partial<Credential> } = {}
) {
  const selected = options.work ?? work;
  const wall = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const mono = vi.spyOn(performance, 'now').mockReturnValue(0);
  const caller = new AbortController();
  const events: string[] = [];
  const consume = vi.fn(() => {
    events.push('quota-consumed');
    return true;
  });
  const loadCredential = vi.fn<LoadCredential>((accepted) => {
    events.push('credential-loaded');
    return Promise.resolve({
      ...accepted,
      accessToken: 'synthetic-current-token',
      tokenExpiresAt: NOW + 1_000,
      ...options.credential,
    });
  });
  reserve.mockImplementation(() => {
    events.push('quota-reserved');
    return Promise.resolve({ consume });
  });
  send.mockImplementation((url) => {
    events.push('wire');
    return Promise.resolve(json(feed, url));
  });
  const transport = createJumiaWebStockReadTransport({ loadCredential });
  const ports = {
    loadAcceptedStockFeed: vi.fn<Ports['loadAcceptedStockFeed']>(() =>
      Promise.resolve(selected)
    ),
    ...transport,
    recordStockFeedSettlement: vi.fn<Ports['recordStockFeedSettlement']>(() => {
      events.push('settle');
      return Promise.resolve(receipt);
    }),
  };
  return {
    events,
    loadCredential,
    consume,
    wall,
    mono,
    caller,
    ports,
    run: () => reconcileJumiaWebStockFeed(ports, caller.signal),
  };
}

function json(body: unknown, url: string) {
  const response = Response.json(body);
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

export const stockReadTest = {
  feed,
  feedId,
  id,
  json,
  mapping,
  NOW,
  reserve,
  send,
  setup,
  work,
};
