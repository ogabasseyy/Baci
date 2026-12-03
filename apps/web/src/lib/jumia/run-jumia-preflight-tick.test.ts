import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import { runJumiaPreflightTick } from './run-jumia-preflight-tick';

const rpc = vi.hoisted(() => vi.fn());
const sign = vi.hoisted(() => vi.fn());
const send = vi.fn();
const retry = vi.fn();
vi.mock('@/env', () => ({ getCronSecret: () => 'synthetic' }));
vi.mock('@/lib/supabase/scoped', () => ({
  createScopedClient: () => ({ rpc }),
}));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: sign,
}));

const id = '11111111-1111-4111-8111-111111111111';
const epoch = Date.UTC(2030, 0, 1);
const claim = {
  merchantId: id,
  integrationId: id,
  authorizationId: id,
  batchId: id,
  itemId: id,
  environment: 'staging',
  businessClientCode: 'NG',
  claimToken: id,
  generation: 2,
  deadline: '2030-01-01T00:01:00.000001+00:00',
  checkpoint: {
    scope: { bindingId: id, shopId: ' exact shop ', sellerSku: ' SKU/ + ' },
    pageCap: 32,
    successfulPages: 1,
    expectedCursor: ' cursor +/% ',
    tokenHistory: [' cursor +/% '],
  },
};
const terminal = { products: [], isLastPage: true, nextToken: null };
const continuing = { products: [], isLastPage: false, nextToken: ' next ' };
const reply = (data: unknown) => ({ data, error: null, status: 200 });
const claimCall = [
  'claim_jumia_export_preflight',
  { p_environment: 'staging' },
];
const finishCall = (transition: object) => [
  'finish_jumia_export_preflight',
  { p_claim: claim, p_transition: transition },
];
const quotaCall = ['reserve_jumia_request_slot'];
const getPage = vi.fn<Parameters<typeof runJumiaPreflightTick>[0]['getPage']>();
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(epoch);
  sign.mockReturnValue('synthetic');
  rpc.mockReturnValue({ retry });
  retry.mockReturnValue({ abortSignal: send });
  send
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockResolvedValueOnce(reply(true));
  getPage.mockImplementation(async (_target, _query, _budget, admit) =>
    admit()
      ? { kind: 'success', body: continuing }
      : { kind: 'temporary-failure' }
  );
});
afterEach(() => vi.useRealTimers());
it('does not prepare or send a claim after signing exhausts the monotonic budget', async () => {
  const { input } = setup();
  sign.mockImplementationOnce(() => {
    vi.spyOn(performance, 'now').mockReturnValue(input.budget.deadline);
    return 'synthetic';
  });
  try {
    expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'interrupted' });
    expect(send).not.toHaveBeenCalled();
    expect(getPage).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

it('does not execute finish if builder setup consumes the lease', async () => {
  const execute = vi.fn((resolve: (value: unknown) => unknown) =>
    Promise.resolve(resolve(reply(true)))
  );
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockImplementationOnce(() => {
      vi.setSystemTime(epoch + 60_000);
      // biome-ignore lint/suspicious/noThenProperty: PostgREST builders are lazy thenables.
      return { then: execute };
    });
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'interrupted',
  });
  expect(execute).not.toHaveBeenCalled();
});

function setup() {
  const controller = new AbortController();
  const input = {
    headers: new Headers({ authorization: 'Bearer synthetic' }),
    environment: 'staging' as const,
    budget: { deadline: performance.now() + 2_000, signal: controller.signal },
    getPage,
  };
  return { input, controller };
}

it('authenticates before consulting budget or touching any RPC', async () => {
  const { input } = setup();
  input.headers.set('authorization', 'Bearer wrong');
  Object.defineProperty(input, 'budget', {
    get: () => {
      throw Error('read budget before authentication');
    },
  });
  expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'unauthorized' });
  expect(rpc).not.toHaveBeenCalled();
  expect(getPage).not.toHaveBeenCalled();
});

it.each([
  [reply(null), 'idle'],
  [{ ...reply(null), error: 'private' }, 'unavailable'],
  [reply({ ...claim, authorizationId: null }), 'unavailable'],
] as const)('stops after a claim that does not authorize work (%#)', async (response, kind) => {
  send.mockReset().mockResolvedValueOnce(response);
  expect(await runJumiaPreflightTick(setup().input)).toEqual({ kind });
  expect(rpc.mock.calls).toEqual([claimCall]);
  expect(getPage).not.toHaveBeenCalled();
});

it('uses one quota grant for one exact GET and finishes the same claim', async () => {
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(getPage).toHaveBeenCalledExactlyOnceWith(
    {
      environment: 'staging',
      integrationId: id,
      authorizationId: id,
      businessClientCode: 'NG',
    },
    { shopId: ' exact shop ', sellerSku: ' SKU/ + ', cursor: ' cursor +/% ' },
    { deadline: 2000, signal: expect.any(AbortSignal) },
    expect.any(Function)
  );
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
  expect(retry.mock.calls).toEqual([[false], [false], [false]]);
  expect(send.mock.invocationCallOrder[1]).toBeLessThan(
    getPage.mock.invocationCallOrder[0]
  );
  expect(getPage.mock.invocationCallOrder[0]).toBeLessThan(
    send.mock.invocationCallOrder[2]
  );
});

it('defers quota denial without dispatch or cursor progress', async () => {
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply({ granted: false }))
    .mockResolvedValueOnce(reply(true));
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(getPage).not.toHaveBeenCalled();
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
});

it.each([
  'within budget',
  'expired permit',
  'expired lease',
] as const)('composes the real exact GET with final admission and original claim (%s)', async (timing) => {
  const { input } = setup();
  const outbound = vi.fn(async () => Response.json(continuing));
  getPage.mockImplementationOnce((target, query, budget, admit) => {
    const prepared = createJumiaPreflightLookupTransport(
      { ...target, ...query },
      {
        environment: 'staging',
        shopId: ' exact shop ',
        businessClientCode: 'NG',
        accessToken: 'synthetic',
      },
      outbound
    );
    if (timing === 'expired permit') vi.advanceTimersByTime(250);
    if (timing === 'expired lease') vi.setSystemTime(epoch + 60_000);
    return prepared(query, budget, admit);
  });

  expect(await runJumiaPreflightTick(input)).toEqual({
    kind: timing === 'expired lease' ? 'interrupted' : 'applied',
  });
  if (timing === 'within budget') {
    expect(outbound).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/catalog/products?shopId=+exact+shop+&sellerSku=+SKU%2F+%2B+&token=+cursor+%2B%2F%25+',
      expect.objectContaining({ method: 'GET', redirect: 'error' })
    );
    expect(rpc.mock.calls).toEqual([
      claimCall,
      quotaCall,
      finishCall({ kind: 'continue', nextCursor: ' next ' }),
    ]);
  } else {
    expect(outbound).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual(
      timing === 'expired lease'
        ? [claimCall, quotaCall]
        : [
            claimCall,
            quotaCall,
            finishCall({ kind: 'defer', delaySeconds: 30 }),
          ]
    );
  }
});

it.each([
  [{ kind: 'success', body: terminal }, { kind: 'absent' }],
  [
    { kind: 'success', body: { ...terminal, isLastPage: 'true' } },
    { kind: 'blocked' },
  ],
  [{ kind: 'temporary-failure' }, { kind: 'defer', delaySeconds: 30 }],
] as const)('applies only the corresponding validated page transition (%#)', async (response, transition) => {
  getPage.mockImplementationOnce(async (_target, _query, _budget, admit) =>
    admit() ? response : { kind: 'temporary-failure' }
  );
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall(transition),
  ]);
});

it.each([
  'abort',
  'expired',
  'nonfinite',
] as const)('does not claim with an unusable budget (%s)', async (problem) => {
  const { input, controller } = setup();
  if (problem === 'abort') controller.abort();
  else
    input.budget.deadline =
      problem === 'expired' ? performance.now() : Number.POSITIVE_INFINITY;
  expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'interrupted' });
  expect(rpc).not.toHaveBeenCalled();
  expect(getPage).not.toHaveBeenCalled();
});

it.each([
  'lease',
  'task',
  'abort',
] as const)('discards a page if the tick loses its fence (%s)', async (loss) => {
  const { input, controller } = setup();
  getPage.mockImplementationOnce((_target, _query, _budget, admit) => {
    expect(admit()).toBe(true);
    if (loss === 'lease') vi.setSystemTime(epoch + 60_001);
    if (loss === 'task') vi.advanceTimersByTime(2_001);
    if (loss === 'abort') controller.abort();
    return Promise.resolve({ kind: 'success', body: terminal });
  });
  expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'interrupted' });
  expect(rpc.mock.calls).toEqual([claimCall, quotaCall]);
  expect(getPage).toHaveBeenCalledTimes(1);
});

it('does not reserve a quota slot for an expired claim', async () => {
  send
    .mockReset()
    .mockResolvedValueOnce(
      reply({ ...claim, deadline: '2029-12-31T23:59:59.999999+00:00' })
    );
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'interrupted',
  });
  expect(rpc.mock.calls).toEqual([claimCall]);
  expect(getPage).not.toHaveBeenCalled();
});

it('suppresses the GET when the lease is lost while quota is in flight', async () => {
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockImplementationOnce(async () => {
      vi.setSystemTime(epoch + 60_000);
      return reply({ granted: true });
    });
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'interrupted',
  });
  expect(rpc.mock.calls).toEqual([claimCall, quotaCall]);
  expect(getPage).not.toHaveBeenCalled();
});

it('bounds a pending finish before fetch by the lease without resending it', async () => {
  const shortLease = { ...claim, deadline: '2030-01-01T00:00:01.100999+00:00' };
  send
    .mockReset()
    .mockResolvedValueOnce(reply(shortLease))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockReturnValueOnce(new Promise(() => undefined));
  const pending = runJumiaPreflightTick(setup().input);
  await vi.advanceTimersByTimeAsync(99);
  expect(send.mock.calls[2][0].aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toEqual({ kind: 'interrupted' });
  expect(send.mock.calls[2][0].aborted).toBe(true);
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    [
      'finish_jumia_export_preflight',
      {
        p_claim: shortLease,
        p_transition: { kind: 'continue', nextCursor: ' next ' },
      },
    ],
  ]);
});

it.each([
  [reply(false), 'stale'],
  [reply(null), 'indeterminate'],
] as const)('never replays finish regardless of its acknowledgement (%#)', async (response, kind) => {
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockResolvedValueOnce(response);
  expect(await runJumiaPreflightTick(setup().input)).toEqual({ kind });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
});
