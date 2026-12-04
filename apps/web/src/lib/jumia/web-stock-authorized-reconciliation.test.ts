import { afterEach, describe, expect, it, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { createJumiaWebStockAuthorizedReconciliation } from './web-stock-authorized-reconciliation';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const reserve = vi.mocked(reserveJumiaRequestSlot);
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const id = (value: string) =>
  `80000000-0000-4000-8000-${value.padStart(12, '0')}`;
const leaseId = id('1');
const batchId = id('2');
const attemptId = id('3');
const feedId = id('4');
const scope = {
  environment: 'staging',
  merchantId: id('5'),
  integrationId: id('6'),
  shopId: id('7'),
  marketplaceKey: 'jumia-ng',
  connectionType: 'self_authorization',
  grantRevision: '19',
} as const;
const mappings = [
  { mappingId: id('8'), sellerSku: ' Écran-新 ', id: id('a'), stock: 0 },
  { mappingId: id('9'), sellerSku: 'second', id: id('b'), stock: 10 },
];
const outcome = [
  {
    mappingId: id('8'),
    sellerSku: ' Écran-新 ',
    productId: id('a'),
    stock: 0,
    outcome: 'applied',
  },
  {
    mappingId: id('9'),
    sellerSku: 'second',
    productId: id('b'),
    stock: 10,
    outcome: 'failed',
  },
];
const feed = {
  feedSid: feedId,
  feedType: 'STOCK_UPDATE',
  status: 'COMPLETED',
  total: 2,
  completed: 1,
  failed: 1,
  feedItems: [
    { sellerSKU: 'second', productSid: id('b'), status: 'FAILED' },
    { sellerSKU: ' Écran-新 ', productSid: id('a'), status: 'COMPLETED' },
  ],
};
const url = `https://vendor-api-staging.jumia.com/feeds/${feedId}`;
type Binding = Parameters<
  typeof createJumiaWebStockAuthorizedReconciliation
>[0];

function response(body: unknown) {
  return Object.defineProperty(Response.json(body), 'url', { value: url });
}

function setup() {
  const controller = new AbortController();
  const selected = {
    state: 'accepted',
    leaseId,
    batchId,
    attemptId,
    feedId,
    expiresAt: Date.now() + 10_000,
    scope,
  } as const;
  const work = { ...selected, mappings };
  const events: string[] = [];
  const load = vi.fn<Binding['executor']['load_feed_reconciliation']>(
    async () => {
      events.push('load-closed');
      return work;
    }
  );
  const settle = vi.fn<Binding['executor']['settle_authorized_feed']>(
    async () => {
      events.push('settle-committed');
      return { status: 'committed', value: true };
    }
  );
  const loadCredential = vi.fn<Binding['loadCredential']>(async (renewal) => {
    events.push('credential');
    return {
      ...renewal,
      accessToken: 'synthetic-authorized-bearer',
      tokenExpiresAt: renewal.expiresAt,
    };
  });
  const consume = vi.fn(() => {
    events.push('quota-spent');
    return true;
  });
  reserve.mockImplementation(async () => {
    events.push('quota-reserved');
    return { consume };
  });
  send.mockImplementation(async () => {
    events.push('wire');
    return response(feed);
  });
  const executor = {
    load_feed_reconciliation: load,
    settle_authorized_feed: settle,
  };
  const run = createJumiaWebStockAuthorizedReconciliation({
    selected,
    executor,
    loadCredential,
  });
  return {
    run: () => run(controller.signal),
    selected,
    work,
    executor,
    load,
    settle,
    loadCredential,
    events,
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('authorized stock reconciliation binding', () => {
  it('loads exact SQL work, reads one fixed feed under quota, then settles the verified outcome after a committed response', async () => {
    const { run, load, loadCredential, work, settle, events } = setup();
    expect(await run()).toBe('settled');
    expect(events).toEqual([
      'load-closed',
      'credential',
      'quota-reserved',
      'quota-spent',
      'wire',
      'settle-committed',
    ]);
    expect(load).toHaveBeenCalledExactlyOnceWith(
      { p_lease: leaseId },
      expect.any(AbortSignal)
    );
    expect(loadCredential).toHaveBeenCalledExactlyOnceWith(
      work,
      expect.any(AbortSignal)
    );
    expect(send).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        signal: expect.any(AbortSignal),
      })
    );
    expect(
      new Headers(send.mock.calls[0]?.[1].headers).get('authorization')
    ).toBe('Bearer synthetic-authorized-bearer');
    expect(settle).toHaveBeenCalledExactlyOnceWith(
      {
        p_batch: batchId,
        p_lease: leaseId,
        p_attempt: attemptId,
        p_feed: feedId,
        p_outcomes: outcome,
      },
      expect.any(AbortSignal)
    );
    expect(await run()).toBe('held');
    expect(send).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it.each([
    { leaseId: id('c') },
    { batchId: id('c') },
    { attemptId: id('c') },
    { feedId: id('c') },
    { scope: { ...scope, merchantId: id('c') } },
    { scope: { ...scope, shopId: id('c') } },
    { scope: { ...scope, environment: 'production' } },
    { scope: { ...scope, grantRevision: '18' } },
    { scope: { ...scope, unexpected: 'authority' } },
    { expiresAt: 1 },
    { extra: 'column' },
    { mappings: [] },
    {
      mappings: Array.from({ length: 101 }, (_, n) => ({
        mappingId: id(String(n + 100)),
        id: id(String(n + 500)),
        sellerSku: `sku${n}`,
        stock: 0,
      })),
    },
    { mappings: [{ ...mappings[0], stock: 2_147_483_648 }] },
    { mappings: [{ ...mappings[0], extra: 'column' }] },
  ])('holds mismatched or invalid SQL projection %o before loading credentials', async (change) => {
    const { run, load, work, loadCredential, settle } = setup();
    load.mockResolvedValueOnce({ ...work, ...change });
    expect(await run()).toBe('held');
    expect(loadCredential).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it('does not meter a credential for another accepted feed', async () => {
    const { run, work, loadCredential, settle } = setup();
    loadCredential.mockResolvedValueOnce({
      ...work,
      feedId: id('c'),
      accessToken: 'synthetic-mismatch',
      tokenExpiresAt: work.expiresAt,
    });
    expect(await run()).toBe('held');
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it.each([
    { feedSid: id('c') },
    { feedItems: [feed.feedItems[0]] },
    { status: 'IN_PROGRESS' },
  ])('never settles foreign or ambiguous provider evidence %o', async (change) => {
    const { run, settle } = setup();
    send.mockResolvedValueOnce(response({ ...feed, ...change }));
    expect(await run()).toBe('held');
    expect(await run()).toBe('held');
    expect(send).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });

  it.each([
    true,
    'true',
    { status: 'provisional', value: true },
    { status: 'committed', value: 'true' },
    { status: 'committed', value: false },
    { status: 'committed', value: true, alternate: true },
  ])('does not claim success from an uncommitted or nonliteral receipt %o', async (receipt) => {
    const { run, load, settle } = setup();
    settle.mockResolvedValueOnce(receipt);
    expect(await run()).toBe('held');
    expect(await run()).toBe('held');
    expect(load).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never reads or settles again if the committed response is lost', async () => {
    const { run, load, settle } = setup();
    let wrote = false;
    settle.mockImplementationOnce(async () => {
      wrote = true;
      throw new Error('synthetic lost transaction acknowledgment');
    });
    expect(await run()).toBe('held');
    expect(wrote).toBe(true);
    expect(await run()).toBe('held');
    expect(load).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('holds a late acknowledgement without rereading the feed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout'] });
    const { run, load, settle } = setup();
    const ack = Promise.withResolvers<unknown>();
    settle.mockReturnValueOnce(ack.promise);
    const pending = run();
    await vi.advanceTimersByTimeAsync(1);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(await run()).toBe('held');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBe('held');
    ack.resolve({ status: 'committed', value: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
