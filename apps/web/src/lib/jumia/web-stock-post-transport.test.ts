import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaWebStockPostTransport } from './web-stock-post-transport';
import { runJumiaWebStockSend } from './web-stock-sync-send';

const leaseId = '00000000-0000-4000-8000-000000000001';
const batchId = '00000000-0000-4000-8000-000000000002';
const proofId = '00000000-0000-4000-8000-000000000003';
const attemptId = '00000000-0000-4000-8000-000000000004';
const feedId = '00000000-0000-4000-8000-000000000005';
const productsBody =
  '{"products":[{"sellerSku":" Écran-新 ","id":"00000000-0000-4000-8000-000000000006","stock":0}]}';

type Coordinator = Parameters<typeof runJumiaWebStockSend>[0];
type Wire = Parameters<typeof createJumiaWebStockPostTransport>[0];
function mockJob(
  mode: 'oauth' | 'self_authorization' = 'oauth',
  environment: 'production' | 'staging' = 'staging'
) {
  const expiresAt = Date.now() + 10_000;
  const work = {
    state: 'new' as const,
    leaseId,
    batchId,
    scope: {
      environment,
      merchantId: '00000000-0000-4000-8000-000000000011',
      integrationId: '00000000-0000-4000-8000-000000000012',
      shopId: '00000000-0000-4000-8000-000000000013',
      marketplaceKey: 'jumia-ng',
      connectionType: mode,
      grantRevision: '3',
    },
    expiresAt,
    mappings: [
      {
        mappingId: '00000000-0000-4000-8000-000000000014',
        id: '00000000-0000-4000-8000-000000000006',
        sellerSku: ' Écran-新 ',
        stock: 0,
      },
    ],
  };
  const acknowledged = (request: Parameters<Wire['commitExactFrame']>[0]) => ({
    status: 'committed',
    attemptId,
    batchId: request.batchId,
    leaseId: request.leaseId,
    proofId: request.proofId,
    permitId: request.permitId,
    wireSha256: request.wireSha256,
  });
  const loadCredential = vi.fn<Wire['loadCredential']>(async () => ({
    accessToken: 'synthetic.bearer',
    tokenExpiresAt: expiresAt,
    scope: work.scope,
  }));
  const commitExactFrame = vi.fn<Wire['commitExactFrame']>(async (request) =>
    acknowledged(request)
  );
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ feedId }, { status: 201 })
  );
  const recordStockAcceptance = vi.fn<Coordinator['recordStockAcceptance']>(
    async () => ({ leaseId, batchId, attemptId, feedId })
  );
  const transport = createJumiaWebStockPostTransport(
    { commitExactFrame, loadCredential },
    send
  );
  const ports: { -readonly [K in keyof Coordinator]: Coordinator[K] } = {
    loadLeaseWork: async () => work,
    proveSingleActiveMarketplace: async () => ({
      leaseId,
      batchId,
      scope: work.scope,
      proofId,
      expiresAt,
      activeMarketplaceKeys: ['jumia-ng'],
    }),
    ...transport,
    recordStockAcceptance,
  };
  const signal = new AbortController().signal;
  return {
    acknowledged,
    commitExactFrame,
    loadCredential,
    ports,
    recordStockAcceptance,
    run: () => runJumiaWebStockSend(ports, signal),
    send,
    transport,
    work,
  };
}

afterEach(() => vi.restoreAllMocks());
it.each([
  ['oauth', 'staging', 'https://vendor-api-staging.jumia.com'],
  ['self_authorization', 'production', 'https://vendor-api.jumia.com'],
] as const)('sends exact %s stock only after its committed frame', async (mode, env, origin) => {
  const job = mockJob(mode, env);
  expect(await job.run()).toBe('accepted');
  expect(job.commitExactFrame).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      batchId,
      leaseId,
      proofId,
      scope: job.work.scope,
      wireSha256: createHash('sha256').update(productsBody).digest('hex'),
    }),
    expect.any(AbortSignal)
  );
  expect(job.send).toHaveBeenCalledExactlyOnceWith(
    `${origin}/feeds/products/stock`,
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      body: productsBody,
      headers: {
        authorization: 'Bearer synthetic.bearer',
        accept: 'application/json',
        'content-type': 'application/json',
      },
    })
  );
  expect(job.commitExactFrame.mock.invocationCallOrder[0]).toBeLessThan(
    job.send.mock.invocationCallOrder[0]
  );
});

it.each([
  'missing',
  'wrong wire bytes',
  'wrong proof',
  'rollback',
] as const)('does not dispatch with %s transaction evidence', async (reason) => {
  const job = mockJob();
  job.commitExactFrame.mockImplementationOnce(async (frame) => {
    if (reason === 'missing') throw Error('commit response not received');
    const result = job.acknowledged(frame);
    if (reason === 'wrong wire bytes')
      return { ...result, wireSha256: 'a'.repeat(64) };
    if (reason === 'wrong proof') return { ...result, proofId: attemptId };
    return { ...result, status: 'rolled-back' };
  });
  expect(await job.run()).toBe('held');
  expect(job.send).not.toHaveBeenCalled();
  expect(job.recordStockAcceptance).not.toHaveBeenCalled();
});

it('does not load a credential from a different grant revision', async () => {
  const job = mockJob();
  job.loadCredential.mockResolvedValueOnce({
    accessToken: 'synthetic.bearer',
    tokenExpiresAt: job.work.expiresAt,
    scope: { ...job.work.scope, grantRevision: '4' },
  });
  expect(await job.run()).toBe('held');
  expect(job.commitExactFrame).not.toHaveBeenCalled();
  expect(job.send).not.toHaveBeenCalled();
});

it('does not send on a late commit even if wall time did not advance', async () => {
  let elapsed = 10;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const job = mockJob();
  job.commitExactFrame.mockImplementationOnce(async (frame) => {
    elapsed += 250;
    return job.acknowledged(frame);
  });
  expect(await job.run()).toBe('held');
  expect(job.send).not.toHaveBeenCalled();
});

it('returns held when the transaction adapter ignores its abort signal', async () => {
  const job = mockJob();
  const receipt = Promise.withResolvers<unknown>();
  const watchdog = new AbortController();
  job.commitExactFrame.mockImplementationOnce(() => receipt.promise);
  try {
    expect(
      await Promise.race([
        job.run(),
        delay(750, 'still waiting on store', { signal: watchdog.signal }),
      ])
    ).toBe('held');
    receipt.resolve(job.acknowledged(job.commitExactFrame.mock.calls[0][0]));
    await Promise.resolve();
    expect(job.send).not.toHaveBeenCalled();
  } finally {
    watchdog.abort();
  }
});
it('records a known receipt after the send proof expires but within the original lease', async () => {
  let elapsed = 10;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const job = mockJob();
  job.ports.proveSingleActiveMarketplace = async () => ({
    batchId,
    leaseId,
    proofId,
    scope: job.work.scope,
    expiresAt: Date.now() + 80,
    activeMarketplaceKeys: ['jumia-ng'],
  });
  job.send.mockImplementationOnce(async () => {
    elapsed += 275;
    return Response.json({ feedId }, { status: 201 });
  });
  expect(await job.run()).toBe('accepted');
  expect(job.send).toHaveBeenCalledTimes(1);
  expect(job.recordStockAcceptance).toHaveBeenCalledTimes(1);
});
it('cannot reuse a committed indication, including concurrently', async () => {
  const job = mockJob();
  job.ports.sendStockFeedOnce = async (frame, signal) => {
    const [first, duplicate] = await Promise.all([
      job.transport.sendStockFeedOnce(frame, signal),
      job.transport.sendStockFeedOnce(frame, signal),
    ]);
    expect(duplicate).toBeNull();
    return first;
  };
  expect(await job.run()).toBe('accepted');
  expect(job.send).toHaveBeenCalledTimes(1);
});
it('cannot repeat the database claim before sending', async () => {
  const job = mockJob();
  job.ports.commitStockAttempt = async (frame, signal) => {
    const first = await job.transport.commitStockAttempt(frame, signal);
    expect(await job.transport.commitStockAttempt(frame, signal)).toBeNull();
    return first;
  };
  expect(await job.run()).toBe('accepted');
  expect(job.commitExactFrame).toHaveBeenCalledTimes(1);
  expect(job.send).toHaveBeenCalledTimes(1);
});
it('holds if the emitted product list differs from the committed bytes', async () => {
  const job = mockJob();
  job.ports.sendStockFeedOnce = (frame, signal) =>
    job.transport.sendStockFeedOnce(
      {
        ...frame,
        products: frame.products.map((product) => ({
          ...product,
          sellerSku: 'Écran-新',
        })),
      },
      signal
    );
  expect(await job.run()).toBe('held');
  expect(job.commitExactFrame).toHaveBeenCalledTimes(1);
  expect(job.send).not.toHaveBeenCalled();
});
it.each([
  [200, JSON.stringify({ feedId })],
  [201, `{"feedId":"${feedId}","feedId":"${attemptId}"}`],
  [201, JSON.stringify({ feedId, conflicting: true })],
  [201, '{"feedId":"ffffffff-ffff-ffff-ffff-ffffffffffff"}'],
  [302, JSON.stringify({ feedId })],
  [401, JSON.stringify({ feedId })],
])('holds without retry after HTTP %s with receipt %s', async (status, body) => {
  const job = mockJob();
  job.send.mockResolvedValueOnce(
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })
  );
  expect(await job.run()).toBe('held');
  expect(job.send).toHaveBeenCalledTimes(1);
  expect(job.recordStockAcceptance).not.toHaveBeenCalled();
});
it('does not replay when the HTTP response is lost after dispatch', async () => {
  const job = mockJob();
  job.send.mockRejectedValueOnce(Error('lost response'));
  expect(await job.run()).toBe('held');
  expect(await job.run()).toBe('held');
  expect(job.send).toHaveBeenCalledTimes(1);
  expect(job.recordStockAcceptance).not.toHaveBeenCalled();
});
it('does not record an otherwise valid ID from a ranged response', async () => {
  const job = mockJob();
  job.send.mockResolvedValueOnce(
    Response.json(
      { feedId },
      {
        status: 201,
        headers: { 'content-range': 'bytes 0-48/100' },
      }
    )
  );
  expect(await job.run()).toBe('held');
  expect(job.recordStockAcceptance).not.toHaveBeenCalled();
});
