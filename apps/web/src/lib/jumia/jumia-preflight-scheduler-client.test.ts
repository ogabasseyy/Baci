import { beforeEach, expect, it, vi } from 'vitest';
import { createJumiaPreflightSchedulerClient as create } from './jumia-preflight-scheduler-client';

const m = vi.hoisted(() => ({
  secret: vi.fn(),
  sign: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  retry: vi.fn(),
  send: vi.fn(),
  wire: vi.fn(),
}));
vi.mock('@/env', () => ({
  getCronSecret: m.secret,
  getSupabaseAnonKey: () => 'synthetic',
  getSupabaseUrl: () => 'https://synthetic.invalid',
}));
vi.mock('@/lib/supabase/scoped', () => ({ createScopedClient: m.client }));
vi.mock('@/lib/supabase/scoped-jwt', () => ({ signScopedSupabaseJwt: m.sign }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: m.wire,
}));
const headers = new Headers({ authorization: 'Bearer synthetic' });
const id = '11111111-1111-4111-8111-111111111111';
const scope = { bindingId: id, shopId: 'shop', sellerSku: ' sku ' };
const checkpoint = {
  scope,
  pageCap: 32,
  successfulPages: 1,
  expectedCursor: ' a ',
  tokenHistory: [' a '],
};
const snapshot = {
  merchantId: id,
  integrationId: id,
  authorizationId: id,
  batchId: id,
  itemId: id,
  environment: 'staging',
  businessClientCode: 'NG',
  claimToken: id,
  generation: 2,
  deadline: '2030-12-01T00:00:00.123456+00:00',
  checkpoint,
};
const reply = (data: unknown) => ({ data, error: null, status: 200 });
beforeEach(() => {
  vi.resetAllMocks();
  m.secret.mockReturnValue('synthetic');
  m.sign.mockReturnValue('scoped');
  m.client.mockReturnValue({ rpc: m.rpc });
  m.rpc.mockReturnValue({ retry: m.retry });
  m.retry.mockReturnValue({ abortSignal: m.send });
  m.send.mockResolvedValue(reply(snapshot));
});
async function claimed() {
  const result = await create(headers)?.claim('staging');
  if (result?.kind !== 'claimed') throw Error('expected claim');
  return result;
}
it('denies invalid auth without signing or dispatch', () => {
  expect(create(new Headers())).toBeNull();
  expect(create(new Headers({ 'x-cron-secret': 'wrong' }))).toBeNull();
  for (const secret of [undefined, '', 'wrong']) {
    m.secret.mockReturnValue(secret);
    expect(create(headers)).toBeNull();
  }
  m.secret.mockImplementation(() => {
    throw Error('private');
  });
  expect(create(headers)).toBeNull();
  expect(m.sign).not.toHaveBeenCalled();
  expect(m.client).not.toHaveBeenCalled();
  expect(m.rpc).not.toHaveBeenCalled();
});
it('requires explicit environment and separates no work from errors', async () => {
  const client = create(headers);
  // @ts-expect-error runtime boundary
  expect(await client?.claim('dev')).toEqual({ kind: 'unavailable' });
  expect(m.sign).not.toHaveBeenCalled();
  m.send
    .mockResolvedValueOnce(reply(null))
    .mockResolvedValueOnce({ ...reply(null), error: 'private' })
    .mockRejectedValueOnce(Error('private'));
  expect(await client?.claim('production')).toEqual({ kind: 'idle' });
  expect(m.rpc).toHaveBeenCalledWith('claim_jumia_export_preflight', {
    p_environment: 'production',
  });
  for (let i = 0; i < 2; i++)
    expect(await client?.claim('production')).toEqual({ kind: 'unavailable' });
});
it.each([
  { extra: true },
  { environment: 'production' },
  { authorizationId: null },
  { generation: Number.MAX_SAFE_INTEGER + 1 },
  { deadline: 'invalid' },
  ...[
    { expectedCursor: null },
    { expectedCursor: 'a' },
    { pageCap: 33 },
    { successfulPages: 2 },
    { scope: { ...scope, sellerSku: 'é'.repeat(257) } },
    { successfulPages: 2, tokenHistory: [' a ', ' a '] },
    { expectedCursor: 'é'.repeat(1025), tokenHistory: ['é'.repeat(1025)] },
  ].map((change) => ({ checkpoint: { ...checkpoint, ...change } })),
])('rejects inconsistent claim %#', async (change) => {
  m.send.mockResolvedValue(reply({ ...snapshot, ...change }));
  expect(await create(headers)?.claim('staging')).toEqual({
    kind: 'unavailable',
  });
});
it('binds immutable exact CAS evidence and signs separately per operation', async () => {
  const work = await claimed();
  expect(work.claim).toEqual(snapshot);
  expect(Object.isFrozen(work.claim.checkpoint.tokenHistory)).toBe(true);
  const transition = { kind: 'continue' as const, nextCursor: ' +/% ' };
  m.send.mockResolvedValue(reply(true));
  expect(await work.finish(transition)).toBe('applied');
  expect(m.rpc.mock.calls).toEqual([
    ['claim_jumia_export_preflight', { p_environment: 'staging' }],
    [
      'finish_jumia_export_preflight',
      { p_claim: snapshot, p_transition: transition },
    ],
  ]);
  expect(m.retry.mock.calls).toEqual([[false], [false]]);
  expect(m.client.mock.calls).toEqual([
    ['scoped', expect.any(Function)],
    ['scoped', expect.any(Function)],
  ]);
  const [first, second] = m.sign.mock.calls.map(([jwt]) => jwt);
  for (const jwt of [first, second]) {
    expect(Number.isSafeInteger(jwt.iat)).toBe(true);
    expect(jwt).toEqual({
      aud: 'authenticated',
      role: 'jumia_preflight_worker',
      jumia_preflight_context: 'server-duplicate-preflight',
      iat: jwt.iat,
      exp: jwt.iat + 15,
      jti: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
  }
  expect(first.jti).not.toEqual(second.jti);
});
it.each([
  [reply(false), 'stale'],
  [reply(null), 'indeterminate'],
  [{ ...reply(true), error: 'private' }, 'indeterminate'],
  [reply('true'), 'indeterminate'],
] as const)('consumes finish before awaiting %#', async (response, expected) => {
  const work = await claimed();
  m.send.mockResolvedValue(response);
  const finish = () => work.finish({ kind: 'absent' });
  expect(await Promise.all([finish(), finish()])).toEqual([expected, 'used']);
  expect(await finish()).toBe('used');
  expect(m.rpc).toHaveBeenCalledTimes(2);
});
it.each([
  { kind: 'absent', claim: snapshot },
  { kind: 'continue', nextCursor: ' a ' },
  { kind: 'continue', nextCursor: 'é'.repeat(1025) },
  { kind: 'continue', nextCursor: ' ' },
  { kind: 'defer' },
  { kind: 'retry', delaySeconds: 86401 },
  { kind: 'reset', extra: true },
])('rejects invalid transition %#', async (transition) => {
  const work = await claimed();
  expect(
    await work.finish(transition as Parameters<typeof work.finish>[0])
  ).toBe('invalid');
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
it('accepts initial checkpoint and bounded deferral', async () => {
  m.send
    .mockResolvedValueOnce(
      reply({
        ...snapshot,
        checkpoint: {
          ...checkpoint,
          successfulPages: 0,
          expectedCursor: null,
          tokenHistory: [],
        },
      })
    )
    .mockResolvedValueOnce(reply(true));
  expect(
    await (await claimed()).finish({ kind: 'defer', delaySeconds: 1 })
  ).toBe('applied');
});
it('propagates abort even when transport never settles and refuses replay', async () => {
  const work = await claimed();
  const controller = new AbortController();
  m.send.mockReturnValue(new Promise(() => {}));
  const pending = work.finish({ kind: 'blocked' }, controller.signal);
  controller.abort();
  expect(await pending).toBe('indeterminate');
  expect(m.send.mock.calls[1][0].aborted).toBe(true);
  expect(await work.finish({ kind: 'blocked' })).toBe('used');
  expect(await create(headers)?.claim('staging', controller.signal)).toEqual({
    kind: 'unavailable',
  });
  expect(m.sign).toHaveBeenCalledTimes(2);
});
it('bounds stalled RPCs independently of caller cancellation', async () => {
  const timer = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(timer.signal);
  try {
    m.send.mockReturnValue(new Promise(() => {}));
    const pending = create(headers)?.claim('production');
    expect(timeout).toHaveBeenCalledWith(5000);
    timer.abort();
    expect(await pending).toEqual({ kind: 'unavailable' });
    expect(m.send.mock.calls[0][0].aborted).toBe(true);
  } finally {
    timeout.mockRestore();
  }
});
it.each([
  ['auth', 'interrupted', 0],
  ['fetch', 'indeterminate', 1],
] as const)('classifies abort during pending SDK %s', async (phase, expected, wireCalls) => {
  const work = await claimed();
  const sdk = await vi.importActual<typeof import('@/lib/supabase/scoped')>(
    '@/lib/supabase/scoped'
  );
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const caller = new AbortController();
  const pause = () => {
    entered.resolve();
    return resume.promise;
  };
  m.wire.mockImplementationOnce(async () => {
    await pause();
    throw new Error('synthetic fetch interrupted');
  });
  m.client.mockImplementationOnce(
    (...args: Parameters<typeof sdk.createScopedClient>) => {
      const client = sdk.createScopedClient(...args);
      vi.spyOn(client.auth, 'getSession').mockImplementationOnce(async () => {
        if (phase === 'auth') await pause();
        return { data: { session: null }, error: null };
      });
      return client;
    }
  );
  let result: unknown;
  try {
    const pending = work.finish({ kind: 'blocked' }, caller.signal, () => true);
    await entered.promise;
    caller.abort();
    result = await pending;
  } finally {
    resume.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  expect(m.wire).toHaveBeenCalledTimes(wireCalls);
  expect(result).toBe(expected);
  expect(await work.finish({ kind: 'blocked' })).toBe('used');
});
it('does not replay or expose a rejected finish transport', async () => {
  const work = await claimed();
  m.send.mockRejectedValue(Error('private transport detail'));
  expect(await work.finish({ kind: 'collision' })).toBe('indeterminate');
  expect(await work.finish({ kind: 'collision' })).toBe('used');
  expect(m.rpc).toHaveBeenCalledTimes(2);
});
it.each([
  ['auth', 'interrupted', 0],
  ['fetch', 'indeterminate', 1],
] as const)('classifies a finish when the gate closes during SDK %s', async (phase, expected, wireCalls) => {
  const work = await claimed();
  const sdk = await vi.importActual<typeof import('@/lib/supabase/scoped')>(
    '@/lib/supabase/scoped'
  );
  let live = true;
  m.wire.mockImplementationOnce(async () => {
    live = false;
    throw new Error('synthetic fetch attempted');
  });
  m.client.mockImplementationOnce(
    (...args: Parameters<typeof sdk.createScopedClient>) => {
      const client = sdk.createScopedClient(...args);
      vi.spyOn(client.auth, 'getSession').mockImplementationOnce(async () => {
        await Promise.resolve();
        if (phase === 'auth') live = false;
        return { data: { session: null }, error: null };
      });
      return client;
    }
  );
  expect(await work.finish({ kind: 'blocked' }, undefined, () => live)).toBe(
    expected
  );
  expect(m.wire).toHaveBeenCalledTimes(wireCalls);
});
