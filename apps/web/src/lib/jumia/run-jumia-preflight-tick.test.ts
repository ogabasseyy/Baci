import { expect, it, vi } from 'vitest';
import {
  authorizationId,
  claim,
  claimCall,
  continuing,
  epoch,
  finishCall,
  id,
  merchantId,
  preparePage,
  quotaCall,
  reply,
  retry,
  rpc,
  runJumiaPreflightTick,
  scopeCall,
  scopeCallFor,
  send,
  sendPage,
  setup,
  sign,
  terminal,
  verifiedScope,
} from './run-jumia-preflight-tick.test-fixtures';

it('does not prepare or send a claim after signing exhausts the monotonic budget', async () => {
  const { input } = setup();
  sign.mockImplementationOnce(() => {
    vi.spyOn(performance, 'now').mockReturnValue(input.budget.deadline);
    return 'synthetic';
  });
  try {
    expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'interrupted' });
    expect(send).not.toHaveBeenCalled();
    expect(preparePage).not.toHaveBeenCalled();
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
  expect(preparePage).not.toHaveBeenCalled();
});

it.each([
  [reply(null), 'idle'],
  [{ ...reply(null), error: 'private' }, 'unavailable'],
  [reply({ ...claim, authorizationId: null }), 'unavailable'],
  [reply({ ...claim, environment: 'production' }), 'unavailable'],
  [reply({ ...claim, epoch: id }), 'unavailable'],
] as const)('stops after a claim that does not authorize work (%#)', async (response, kind) => {
  send.mockReset().mockResolvedValueOnce(response);
  expect(await runJumiaPreflightTick(setup().input)).toEqual({ kind });
  expect(rpc.mock.calls).toEqual([claimCall]);
  expect(preparePage).not.toHaveBeenCalled();
});

it('uses one quota grant for one exact GET and finishes the same claim', async () => {
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(preparePage).toHaveBeenCalledExactlyOnceWith(
    {
      merchantId,
      environment: 'staging',
      integrationId: id,
      authorizationId,
      businessClientCode: 'NG',
      shopId: ' exact shop ',
      sellerSku: ' SKU/ + ',
      cursor: ' cursor +/% ',
    },
    { deadline: 2000, signal: expect.any(AbortSignal) },
    claim,
    verifiedScope
  );
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
  expect(retry.mock.calls).toEqual([[false], [false], [false]]);
  expect(preparePage).toHaveBeenCalledBefore(sendPage);
  expect(sendPage).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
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
  expect(sendPage).not.toHaveBeenCalled();
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
});

it.each([
  [{ kind: 'success', body: terminal }, { kind: 'absent' }],
  [
    { kind: 'success', body: { ...terminal, isLastPage: 'true' } },
    { kind: 'blocked' },
  ],
  [
    { kind: 'temporary-failure', phase: 'attempted', reason: 'malformed' },
    { kind: 'defer', delaySeconds: 30 },
  ],
] as const)('applies only the corresponding validated page transition (%#)', async (response, transition) => {
  sendPage.mockImplementationOnce(async (admit) =>
    admit()
      ? response
      : { kind: 'temporary-failure', phase: 'not-sent', reason: 'admission' }
  );
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall(transition),
  ]);
});

it('finishes as blocked rather than retrying a page with an oversized continuation', async () => {
  sendPage.mockImplementationOnce(async (admit) =>
    admit()
      ? {
          kind: 'success',
          body: { ...continuing, nextToken: `${'é'.repeat(1024)}x` },
        }
      : { kind: 'temporary-failure', phase: 'not-sent', reason: 'admission' }
  );
  expect(await runJumiaPreflightTick(setup().input)).toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall({ kind: 'blocked' }),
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
  expect(preparePage).not.toHaveBeenCalled();
});

it.each([
  'lease',
  'task',
  'abort',
] as const)('discards a page if the tick loses its fence (%s)', async (loss) => {
  const { input, controller } = setup();
  sendPage.mockImplementationOnce((admit) => {
    expect(admit()).toBe(true);
    if (loss === 'lease') vi.setSystemTime(epoch + 60_001);
    if (loss === 'task') vi.advanceTimersByTime(2_001);
    if (loss === 'abort') controller.abort();
    return Promise.resolve({ kind: 'success', body: terminal });
  });
  expect(await runJumiaPreflightTick(input)).toEqual({ kind: 'interrupted' });
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall, quotaCall]);
  expect(sendPage).toHaveBeenCalledTimes(1);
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
  expect(preparePage).not.toHaveBeenCalled();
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
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall, quotaCall]);
  expect(sendPage).not.toHaveBeenCalled();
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
    scopeCallFor(shortLease),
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
    scopeCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
});
