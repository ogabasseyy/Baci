import { expect, it, vi } from 'vitest';
import {
  claimCall,
  createJumiaPreflightLookupTransport,
  epoch,
  finishCall,
  preparePage,
  quotaCall,
  rpc,
  runJumiaPreflightTick,
  sendPage,
  setup,
} from './run-jumia-preflight-tick.test-fixtures';

function prepareOneGet(outcome: () => Response) {
  const outbound = vi.fn(async () => outcome());
  preparePage.mockImplementationOnce(async (request, budget) => {
    const getPage = createJumiaPreflightLookupTransport(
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
      send: (admit) => getPage(request, budget, admit),
    };
  });
  return outbound;
}

it.each([
  [429, '76', 76],
  [503, 'Tue, 01 Jan 2030 00:00:12 GMT', 12],
  [502, null, 30],
  [599, '99999999999', 86400],
  [429, '0', 1],
  [429, '12.5', 30],
  [429, '12, 44', 30],
  [503, 'Mon, 01 Jan 2030 00:00:12 GMT', 30],
  [503, 'Mon, 31 Dec 2029 23:59:59 GMT', 30],
] as const)('finishes one admitted HTTP %d (Retry-After %s) with a bounded %ds retry', async (status, hint, delaySeconds) => {
  vi.setSystemTime(epoch + 250);
  const outbound = prepareOneGet(
    () =>
      new Response(null, {
        status,
        headers: hint === null ? undefined : { 'Retry-After': hint },
      })
  );

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'retry', delaySeconds }),
  ]);
  expect(outbound).toHaveBeenCalledTimes(1);
});

it('schedules a durable retry after one admitted network rejection', async () => {
  const outbound = prepareOneGet(() => {
    throw new Error('synthetic socket failure');
  });

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'retry', delaySeconds: 30 }),
  ]);
  expect(outbound).toHaveBeenCalledTimes(1);
});

it.each([
  400, 404, 410,
])('does not treat HTTP %d as cursor expiry or absence', async (status) => {
  const outbound = prepareOneGet(() =>
    Response.json(
      { error: 'synthetic' },
      { status, headers: { 'Retry-After': '76' } }
    )
  );

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
  expect(outbound).toHaveBeenCalledTimes(1);
});

it('does not charge a retry without synchronous admission', async () => {
  const unadmittedFailure = {
    kind: 'temporary-failure',
    phase: 'attempted',
    reason: 'transport',
    retryDelaySeconds: 30,
  } as const;
  sendPage.mockImplementationOnce(async () => unadmittedFailure);

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'applied',
  });
  expect(rpc.mock.calls).toEqual([
    claimCall,
    quotaCall,
    finishCall({ kind: 'defer', delaySeconds: 30 }),
  ]);
});

it('does not finish a retry if the lease is lost during the GET', async () => {
  const outbound = prepareOneGet(() => {
    vi.setSystemTime(epoch + 60_000);
    return new Response(null, { status: 503 });
  });

  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'interrupted',
  });
  expect(rpc.mock.calls).toEqual([claimCall, quotaCall]);
  expect(outbound).toHaveBeenCalledTimes(1);
});
