import { expect, it, vi } from 'vitest';
import {
  claim,
  claimCall,
  continuing,
  createJumiaPreflightLookupTransport,
  epoch,
  finishCall,
  preparePage,
  quotaCall,
  reply,
  rpc,
  runJumiaPreflightTick,
  scopeCall,
  scopeCallFor,
  send,
  sendPage,
  setup,
  verifiedScope,
} from './run-jumia-preflight-tick.test-fixtures';

it('waits past the quota permit lifetime before reserving for the exact prepared request', async () => {
  const { input } = setup();
  const outbound = vi.fn(async () => Response.json(continuing));
  preparePage.mockImplementationOnce(async (request, budget) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const prepared = createJumiaPreflightLookupTransport(
      request,
      {
        environment: 'staging',
        shopId: ' exact shop ',
        businessClientCode: 'NG',
        accessToken: 'synthetic',
      },
      outbound
    );
    return {
      kind: 'prepared' as const,
      request,
      send: (admit: () => boolean) => prepared(request, budget, admit),
    };
  });
  const pending = runJumiaPreflightTick(input);
  await vi.advanceTimersByTimeAsync(299);
  const callsBeforePreparation = [...rpc.mock.calls];
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toEqual({ kind: 'applied' });

  expect(callsBeforePreparation).toEqual([claimCall, scopeCall]);
  expect(preparePage).toHaveBeenCalledExactlyOnceWith(
    {
      merchantId: claim.merchantId,
      integrationId: claim.integrationId,
      authorizationId: claim.authorizationId,
      environment: 'staging',
      businessClientCode: 'NG',
      shopId: ' exact shop ',
      sellerSku: ' SKU/ + ',
      cursor: ' cursor +/% ',
    },
    { deadline: 2000, signal: expect.any(AbortSignal) },
    claim,
    verifiedScope
  );
  expect(outbound).toHaveBeenCalledExactlyOnceWith(
    'https://vendor-api-staging.jumia.com/catalog/products?shopId=+exact+shop+&sellerSku=+SKU%2F+%2B+&token=+cursor+%2B%2F%25+',
    expect.objectContaining({ method: 'GET', redirect: 'manual' })
  );
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
});

it('passes the exact immutable worker claim to preparation and finishes that same claim', async () => {
  const issued = {
    ...claim,
    batchId: '44444444-4444-4444-8444-444444444444',
    itemId: '55555555-5555-4555-8555-555555555555',
    claimToken: '66666666-6666-4666-8666-666666666666',
    generation: 7,
    deadline: '2030-01-01T00:00:02.123456+00:00',
    checkpoint: {
      ...claim.checkpoint,
      scope: {
        ...claim.checkpoint.scope,
        bindingId: '77777777-7777-4777-8777-777777777777',
      },
      successfulPages: 2,
      tokenHistory: [' earlier ', ' cursor +/% '],
    },
  };
  send
    .mockReset()
    .mockResolvedValueOnce(reply(issued))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockResolvedValueOnce(reply(true));
  const { input } = setup();
  // If incoming input happens to carry similar data, it is not worker authority.
  const callerInput = { ...input, claim: { ...issued, generation: 99 } };
  const mutationResults: boolean[] = [];
  preparePage.mockImplementationOnce(async (request, _budget, snapshot) => {
    if (snapshot) {
      mutationResults.push(
        Reflect.set(snapshot, 'generation', 99),
        Reflect.set(snapshot, 'epoch', 'invented'),
        Reflect.set(snapshot.checkpoint, 'expectedCursor', 'foreign'),
        Reflect.set(snapshot.checkpoint.scope, 'shopId', 'foreign'),
        Reflect.set(snapshot.checkpoint.tokenHistory, 0, 'foreign')
      );
    }
    return { kind: 'prepared', request, send: sendPage };
  });

  await expect(runJumiaPreflightTick(callerInput)).resolves.toEqual({
    kind: 'applied',
  });
  expect(preparePage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      merchantId: issued.merchantId,
      integrationId: issued.integrationId,
      authorizationId: issued.authorizationId,
      environment: issued.environment,
      shopId: issued.checkpoint.scope.shopId,
      sellerSku: issued.checkpoint.scope.sellerSku,
      cursor: issued.checkpoint.expectedCursor,
    }),
    { deadline: 1123, signal: expect.any(AbortSignal) },
    issued,
    verifiedScope
  );
  expect(mutationResults).toEqual([false, false, false, false, false]);
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCallFor(issued),
    quotaCall,
    [
      'finish_jumia_export_preflight',
      {
        p_claim: issued,
        p_transition: { kind: 'continue', nextCursor: ' next ' },
      },
    ],
  ]);
});

it('does not reserve or send when preparation returns a different authorization', async () => {
  const { input } = setup();
  preparePage.mockImplementationOnce(async (request) => ({
    kind: 'prepared',
    request: { ...request, authorizationId: claim.integrationId },
    send: sendPage,
  }));
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply(true));

  await expect(runJumiaPreflightTick(input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
  expect(sendPage).not.toHaveBeenCalled();
});

it.each([
  'expired permit',
  'expired lease',
] as const)('refuses a real exact GET when synchronous admission finds an %s', async (timing) => {
  const { input } = setup();
  const outbound = vi.fn(async () => Response.json(continuing));
  preparePage.mockImplementationOnce(async (request, budget) => {
    const prepared = createJumiaPreflightLookupTransport(
      request,
      {
        environment: 'staging',
        shopId: ' exact shop ',
        businessClientCode: 'NG',
        accessToken: 'synthetic',
      },
      outbound
    );
    return {
      kind: 'prepared',
      request,
      send: (admit) => {
        if (timing === 'expired permit') vi.advanceTimersByTime(250);
        else vi.setSystemTime(epoch + 60_000);
        return prepared(request, budget, admit);
      },
    };
  });

  expect(await runJumiaPreflightTick(input)).toEqual({
    kind: timing === 'expired lease' ? 'interrupted' : 'applied',
  });
  expect(outbound).not.toHaveBeenCalled();
  expect(rpc.mock.calls).toEqual(
    timing === 'expired lease'
      ? [claimCall, scopeCall, quotaCall]
      : [
          claimCall,
          scopeCall,
          quotaCall,
          finishCall({ kind: 'defer', delaySeconds: 30 }),
        ]
  );
});

it.each([
  'wall lease expires',
  'caller aborts',
])('never reserves, sends, or finishes if %s while preparing', async (loss) => {
  const { input, controller } = setup();
  let release: () => void = () => undefined;
  preparePage.mockImplementationOnce(
    (request) =>
      new Promise((resolve) => {
        release = () => resolve({ kind: 'prepared', request, send: sendPage });
      })
  );
  const pending = runJumiaPreflightTick(input);
  await vi.advanceTimersByTimeAsync(0);
  expect(preparePage).toHaveBeenCalledOnce();
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  if (loss === 'caller aborts') controller.abort();
  else vi.setSystemTime(epoch + 60_000);
  release();

  await expect(pending).resolves.toEqual({ kind: 'interrupted' });
  expect(preparePage.mock.calls[0]?.[1].signal.aborted).toBe(true);
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(sendPage).not.toHaveBeenCalled();
});

it.each([
  'declined',
  'threw',
])('defers without reserving when preparation %s under a current lease', async (failure) => {
  if (failure === 'declined')
    preparePage.mockResolvedValueOnce({ kind: 'not-prepared' });
  else preparePage.mockRejectedValueOnce(new Error('private detail'));
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply(true));

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
  expect(sendPage).not.toHaveBeenCalled();
});
