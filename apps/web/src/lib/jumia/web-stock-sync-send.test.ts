import { afterEach, expect, it, vi } from 'vitest';
import { runJumiaWebStockSend } from './web-stock-sync-send';

type Ports = Parameters<typeof runJumiaWebStockSend>[0];
type Work = NonNullable<Awaited<ReturnType<Ports['loadLeaseWork']>>>;
type NewWork = Extract<Work, { state: 'new' }>;
const NOW = Date.parse('2026-08-01T00:00:00Z');
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const attemptId = uuid(5);
const feedId = uuid(10);
const exactSku = '  Écran-新  ';
const scope = {
  merchantId: uuid(1),
  integrationId: uuid(2),
  environment: 'staging',
  shopId: 'vendor-shop-1',
  marketplaceKey: 'NG-1',
  connectionType: 'oauth',
  grantRevision: '9007199254740993',
} as const;
const original = {
  leaseId: uuid(3),
  batchId: uuid(4),
  expiresAt: NOW + 120_000,
  scope,
  state: 'new',
  mappings: [
    { mappingId: uuid(6), sellerSku: exactSku, id: uuid(16), stock: 0 },
    { mappingId: uuid(7), sellerSku: 'SKU-B', id: uuid(17), stock: 4 },
  ],
} as const satisfies NewWork;
function setup(work: NewWork = original) {
  const time = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(0);
  const abort = new AbortController();
  const { leaseId, batchId, expiresAt, scope } = work;
  const identity = { leaseId, batchId };
  const proof = {
    ...identity,
    scope,
    proofId: uuid(8),
    expiresAt: NOW + 90_000,
    activeMarketplaceKeys: ['NG-1'],
  };
  const permit = {
    ...identity,
    proofId: proof.proofId,
    permitId: uuid(9),
    expiresAt: NOW + 60_000,
  };
  const claim = { ...identity, proofId: uuid(8), permitId: uuid(9), attemptId };
  const accepted = { ...identity, attemptId, feedId };
  const lease = { ...identity, scope, expiresAt };
  let durable: Work = work;
  const ports = {
    loadLeaseWork: vi.fn<Ports['loadLeaseWork']>(async () =>
      durable.state === 'accepted' ? { ...durable, leaseId: uuid(91) } : durable
    ),
    proveSingleActiveMarketplace: vi.fn<Ports['proveSingleActiveMarketplace']>(
      async () => proof
    ),
    reserveStockPostPermit: vi.fn<Ports['reserveStockPostPermit']>(
      async () => permit
    ),
    commitStockAttempt: vi.fn<Ports['commitStockAttempt']>(async () => {
      if (durable.state !== 'new') return null;
      durable = { ...lease, state: 'unknown', attemptId };
      return claim;
    }),
    sendStockFeedOnce: vi.fn<Ports['sendStockFeedOnce']>(async () => ({
      feedId,
    })),
    recordStockAcceptance: vi.fn<Ports['recordStockAcceptance']>(async () => {
      durable = { ...lease, ...accepted, state: 'accepted' };
      return accepted;
    }),
  };
  const run = () => runJumiaWebStockSend(ports, abort.signal);
  return { abort, time, monotonic, ports, proof, permit, claim, run };
}
afterEach(() => vi.restoreAllMocks());
function afterPort(
  job: ReturnType<typeof setup>,
  phase: keyof Ports,
  after: () => void
) {
  const port = job.ports[phase];
  const effect = port.getMockImplementation();
  if (!effect) throw new Error('missing synthetic effect');
  port.mockImplementationOnce(async () => {
    const result = await Reflect.apply(effect, undefined, []);
    after();
    return result;
  });
}

async function holdsBefore(job: ReturnType<typeof setup>, port: keyof Ports) {
  expect(await job.run()).toBe('held');
  expect(job.ports[port]).not.toHaveBeenCalled();
}

it.each([
  'oauth',
  'self_authorization',
] as const)('uses the %s proof, one permit and committed attempt for exact stock rows', async (connectionType) => {
  const work = { ...original, scope: { ...scope, connectionType } };
  const { ports, abort, proof, permit, claim, run } = setup(work);
  const { signal } = abort;
  expect(await run()).toBe('accepted');
  const order = Object.values(ports).flatMap(
    (port) => port.mock.invocationCallOrder
  );
  expect(order).toHaveLength(6);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  expect(ports.reserveStockPostPermit.mock.calls).toEqual([
    [work, proof, signal],
  ]);
  const admission = { work, proof, permit };
  expect(ports.commitStockAttempt.mock.calls).toEqual([[admission, signal]]);
  expect(ports.sendStockFeedOnce).toHaveBeenCalledExactlyOnceWith(
    {
      ...admission,
      claim,
      products: [
        { sellerSku: '  Écran-新  ', id: uuid(16), stock: 0 },
        { sellerSku: 'SKU-B', id: uuid(17), stock: 4 },
      ],
    },
    signal
  );
  expect(ports.recordStockAcceptance.mock.calls).toEqual([
    [work, claim, feedId, signal],
  ]);
});

it.each(
  [[], ['NG-1', 'NG-2'], ['NG-1', 'NG-1'], ['NG-2'], ['oauth']].map(
    (activeMarketplaceKeys) => ({ activeMarketplaceKeys })
  )
)('holds without an exact sole-active marketplace: %j', async ({
  activeMarketplaceKeys,
}) => {
  const job = setup();
  job.ports.proveSingleActiveMarketplace.mockResolvedValueOnce({
    ...job.proof,
    activeMarketplaceKeys,
  });
  await holdsBefore(job, 'reserveStockPostPermit');
});
it.each([
  { shopId: 'other' },
  { integrationId: uuid(101) },
  { merchantId: uuid(102) },
  { environment: 'production' },
  { marketplaceKey: 'other' },
  { connectionType: 'self_authorization' },
  { grantRevision: '1' },
] as const)('rejects proof from another scope: %j', async (change) => {
  const job = setup();
  job.ports.proveSingleActiveMarketplace.mockResolvedValueOnce({
    ...job.proof,
    scope: { ...scope, ...change },
  });
  await holdsBefore(job, 'reserveStockPostPermit');
});
it.each([
  'reserveStockPostPermit',
  'commitStockAttempt',
] as const)('holds on denied %s until the store next selects new work', async (phase) => {
  const job = setup();
  job.ports[phase].mockResolvedValueOnce(null);
  expect(await job.run()).toBe('held');
  expect(job.ports.commitStockAttempt).toHaveBeenCalledTimes(
    phase === 'commitStockAttempt' ? 1 : 0
  );
  expect(job.ports.sendStockFeedOnce).not.toHaveBeenCalled();
  expect(await job.run()).toBe('accepted');
  expect(job.ports.sendStockFeedOnce).toHaveBeenCalledTimes(1);
});

it.each([
  'commitStockAttempt',
  'sendStockFeedOnce',
  'recordStockAcceptance',
] as const)('holds when the %s acknowledgement is lost, without re-sending in a fresh invocation', async (phase) => {
  const job = setup();
  afterPort(job, phase, () => {
    throw new Error('lost acknowledgement');
  });
  expect(await job.run()).toBe('held');
  expect(
    await runJumiaWebStockSend(job.ports, new AbortController().signal)
  ).toBe(phase === 'recordStockAcceptance' ? 'reconcile' : 'held');
  expect(job.ports.commitStockAttempt).toHaveBeenCalledTimes(1);
  expect(job.ports.sendStockFeedOnce).toHaveBeenCalledTimes(
    phase === 'commitStockAttempt' ? 0 : 1
  );
});

it.each([
  { leaseId: uuid(11) },
  { batchId: uuid(11) },
  { proofId: uuid(11) },
  { permitId: uuid(11) },
  { attemptId: 'bad' },
])('does not send on mismatched or invalid committed attempt: %j', async (change) => {
  const job = setup();
  job.ports.commitStockAttempt.mockResolvedValueOnce({
    ...job.claim,
    ...change,
  });
  await holdsBefore(job, 'sendStockFeedOnce');
});

it.each([
  'loadLeaseWork',
  'proveSingleActiveMarketplace',
  'reserveStockPostPermit',
  'commitStockAttempt',
] as const)('honors an abort immediately after %s', async (phase) => {
  const job = setup();
  afterPort(job, phase, () => job.abort.abort());
  await holdsBefore(job, 'sendStockFeedOnce');
});
it('does not load pending work on a pre-aborted invocation', async () => {
  const job = setup();
  job.abort.abort();
  await holdsBefore(job, 'loadLeaseWork');
});
it.each([
  ['reserveStockPostPermit', 'commitStockAttempt'],
  ['commitStockAttempt', 'sendStockFeedOnce'],
] as const)('holds after permit expiry and wall rewind during %s', async (during, next) => {
  const job = setup();
  afterPort(job, during, () => {
    job.monotonic.mockReturnValue(job.permit.expiresAt - NOW);
    job.time.mockReturnValue(NOW - 10_000);
  });
  await holdsBefore(job, next);
  expect(job.ports[during]).toHaveBeenCalledTimes(1);
});
it.each([
  [original.expiresAt, 'held', 0],
  [NOW + 90_000, 'accepted', 1],
] as const)('handles an in-flight receipt at %s as %s', async (at, result, records) => {
  const job = setup();
  afterPort(job, 'sendStockFeedOnce', () => {
    job.monotonic.mockReturnValue(at - NOW);
    job.time.mockReturnValue(NOW - 10_000);
  });
  expect(await job.run()).toBe(result);
  expect(job.ports.sendStockFeedOnce).toHaveBeenCalledTimes(1);
  expect(job.ports.recordStockAcceptance).toHaveBeenCalledTimes(records);
});
it('refuses a non-UUID provider receipt, and does not re-send the unknown work', async () => {
  const job = setup();
  job.ports.sendStockFeedOnce.mockResolvedValueOnce({ feedId: 'not-a-uuid' });
  expect(await job.run()).toBe('held');
  expect(await job.run()).toBe('held');
  expect(job.ports.sendStockFeedOnce).toHaveBeenCalledTimes(1);
  expect(job.ports.recordStockAcceptance).not.toHaveBeenCalled();
});

const [first, second] = original.mappings;
const invalidStocks = [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53];
const tooMany = Array.from({ length: 101 }, (_, i) => ({
  ...first,
  mappingId: uuid(100 + i),
  sellerSku: `SKU-${i}`,
}));
it.each([
  { leaseId: 'bad' },
  { batchId: 'bad' },
  { expiresAt: NOW },
  { expiresAt: NOW + 300_001 },
  { scope: { ...scope, marketplaceKey: 'oauth' } },
  { scope: { ...scope, shopId: 'oauth' } },
  { scope: { ...scope, shopId: 'default' } },
  { scope: { ...scope, grantRevision: '9223372036854775808' } },
  { scope: { ...scope, connectionType: 'legacy' } },
  { mappings: [] },
  { mappings: tooMany },
  { mappings: [first, { ...second, sellerSku: exactSku }] },
  { mappings: [first, { ...second, mappingId: uuid(6) }] },
  ...invalidStocks.map((stock) => ({ mappings: [{ ...first, stock }] })),
  { mappings: [{ ...first, sellerSku: 7 }] },
  { mappings: [{ ...first, sellerSku: ' \t ' }] },
  { mappings: [{ ...first, sellerSku: 'é'.repeat(129) }] },
  { mappings: [{ ...first, sellerSku: 'SKU-\ud800' }] },
  { mappings: [{ ...first, id: 'not-a-uuid' }] },
  { mappings: [{ ...first, mappingId: 'bad' }] },
])('holds before proof or quota on malformed lease work: %j', async (change) => {
  const job = setup();
  job.ports.loadLeaseWork.mockResolvedValueOnce({
    ...original,
    ...change,
  } as NewWork);
  await holdsBefore(job, 'proveSingleActiveMarketplace');
});
