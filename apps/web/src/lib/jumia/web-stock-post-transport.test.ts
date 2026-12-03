import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaWebStockCommitStore } from './web-stock-commit-store';
import {
  attemptId,
  authorityId,
  batchId,
  feedId,
  leaseId,
  mockJob,
  productsBody,
  proofId,
} from './web-stock-post-transport.test-helpers';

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
      authorityId,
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
  'wrong authority',
  'rollback',
] as const)('does not dispatch with %s transaction evidence', async (reason) => {
  const job = mockJob();
  job.commitExactFrame.mockImplementationOnce(async (frame) => {
    if (reason === 'missing') throw Error('commit response not received');
    const result = job.acknowledged(frame);
    if (reason === 'wrong wire bytes')
      return { ...result, wireSha256: 'a'.repeat(64) };
    if (reason === 'wrong proof') return { ...result, proofId: attemptId };
    if (reason === 'wrong authority')
      return { ...result, authorityId: attemptId };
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
    authorityId,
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

it.each([
  true,
  false,
])('the real commit store gates the coordinator wire (ack: %s)', async (ack) => {
  const job = mockJob();
  const events: string[] = [];
  const store = createJumiaWebStockCommitStore(async () => ({
    query: async (sql, parameters) => {
      const command = sql.split(' ')[0];
      events.push(command);
      if (command === 'COMMIT' && !ack)
        throw Error('synthetic lost COMMIT response');
      if (command !== 'SELECT') return { command, rows: [] };
      const [batchId, leaseId, proofId, authorityId, permitId, , , wireSha256] =
        parameters ?? [];
      return {
        command,
        rows: [
          {
            receipt: {
              status: 'provisional',
              batchId,
              leaseId,
              proofId,
              authorityId,
              permitId,
              wireSha256,
              attemptId,
            },
          },
        ],
      };
    },
    dispose: (disposition) => events.push(disposition),
  }));
  job.commitExactFrame.mockImplementation(store.commitExactFrame);
  job.send.mockImplementationOnce(async () => {
    events.push('wire');
    return Response.json({ feedId }, { status: 201 });
  });
  expect(await job.run()).toBe(ack ? 'accepted' : 'held');
  expect(events).toEqual(
    ack
      ? ['BEGIN', 'SET', 'SELECT', 'COMMIT', 'reuse', 'wire']
      : ['BEGIN', 'SET', 'SELECT', 'COMMIT', 'discard']
  );
});
