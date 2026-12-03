import { expect, it, vi } from 'vitest';
import {
  claim,
  claimCall,
  createJumiaPreflightSchedulerClient,
  epoch,
  finishCall,
  preparePage,
  quotaCall,
  reply,
  rpc,
  runJumiaPreflightTick,
  scopeCall,
  scopeRetry,
  scopeSend,
  send,
  sendPage,
  setup,
  sign,
  verifiedScope,
} from './run-jumia-preflight-tick.test-fixtures';

it('resolves metadata once with the exact worker claim and distinct signed authority', async () => {
  const scheduler = createJumiaPreflightSchedulerClient(setup().input.headers);
  const work = await scheduler?.claim('staging');
  if (work?.kind !== 'claimed') throw Error('expected claim');
  expect(await work.resolveScope()).toEqual(verifiedScope);
  expect(await work.resolveScope()).toBeNull();
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(scopeRetry.mock.calls).toEqual([[false]]);
  const [claimJwt, scopeJwt] = sign.mock.calls.map(([jwt]) => jwt);
  expect(scopeJwt).toEqual({
    aud: 'authenticated',
    role: 'jumia_preflight_worker',
    jumia_preflight_context: 'resolve-claim-scope',
    jumia_preflight_environment: 'staging',
    jumia_preflight_claim_token: claim.claimToken,
    iat: epoch / 1000,
    exp: epoch / 1000 + 15,
    jti: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(scopeJwt.jti).not.toBe(claimJwt.jti);
  expect(scopeJwt.jti).not.toBe(claim.claimToken);
});

it('pins freshly verified immutable metadata before preparing the exact claim', async () => {
  const held = Promise.withResolvers<ReturnType<typeof reply>>();
  scopeSend.mockReturnValueOnce(held.promise);
  const pending = runJumiaPreflightTick(setup().input);
  await vi.advanceTimersByTimeAsync(0);
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(preparePage).not.toHaveBeenCalled();
  held.resolve(reply(verifiedScope));

  await expect(pending).resolves.toEqual({ kind: 'applied' });
  const preparation = preparePage.mock.calls[0];
  expect(preparation?.slice(2)).toEqual([claim, verifiedScope]);
  expect(Object.isFrozen(preparation?.[3])).toBe(true);
  expect(rpc.mock.calls).toEqual([
    claimCall,
    scopeCall,
    quotaCall,
    finishCall({ kind: 'continue', nextCursor: ' next ' }),
  ]);
});

it.each([
  null,
  { ...verifiedScope, credential: 'synthetic' },
  { ...verifiedScope, epochId: 'A4444444-4444-4444-8444-444444444444' },
  { ...verifiedScope, grantRevision: 2 },
  { ...verifiedScope, grantRevision: '0' },
  { ...verifiedScope, grantRevision: '01' },
  { ...verifiedScope, grantRevision: '9223372036854775808' },
  { ...verifiedScope, tokenExpiresAt: '2030-02-31T00:05:00+00:00' },
  { ...verifiedScope, tokenExpiresAt: '2030-01-01T00:05:00.1234567+00:00' },
  { ...verifiedScope, tokenExpiresAt: '2030-01-01T01:05:00+01:00' },
])('does not prepare or finish an unavailable or malformed scope (%#)', async (value) => {
  scopeSend.mockResolvedValueOnce(reply(value));
  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'unavailable',
  });
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(preparePage).not.toHaveBeenCalled();
  expect(sendPage).not.toHaveBeenCalled();
});

it.each([
  'abort',
  'task expiry',
])('ignores a valid scope reply after %s', async (loss) => {
  const held = Promise.withResolvers<ReturnType<typeof reply>>();
  const { input, controller } = setup();
  scopeSend.mockReturnValueOnce(held.promise);
  const pending = runJumiaPreflightTick(input);
  await vi.advanceTimersByTimeAsync(0);
  if (loss === 'abort') controller.abort();
  else await vi.advanceTimersByTimeAsync(2_000);
  held.resolve(reply(verifiedScope));
  await expect(pending).resolves.toEqual({ kind: 'interrupted' });
  expect(scopeSend.mock.calls[0]?.[0].aborted).toBe(true);
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(preparePage).not.toHaveBeenCalled();
});

it('does not prepare an already expired grant despite a still-live claim', async () => {
  scopeSend.mockResolvedValueOnce(
    reply({ ...verifiedScope, tokenExpiresAt: '2030-01-01T00:00:00+00:00' })
  );
  await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
    kind: 'interrupted',
  });
  expect(rpc.mock.calls).toEqual([claimCall, scopeCall]);
  expect(preparePage).not.toHaveBeenCalled();
});

it.each([
  'monotonic',
  'wall',
])('suppresses the GET if grant expiry crosses the %s fence while quota is pending', async (clock) => {
  scopeSend.mockResolvedValueOnce(
    reply({
      ...verifiedScope,
      tokenExpiresAt: '2030-01-01T00:00:01.100999+00:00',
    })
  );
  send
    .mockReset()
    .mockResolvedValueOnce(reply(claim))
    .mockImplementationOnce(async () => {
      if (clock === 'wall') vi.setSystemTime(epoch + 101);
      else vi.spyOn(performance, 'now').mockReturnValue(101);
      return reply({ granted: true });
    });
  try {
    await expect(runJumiaPreflightTick(setup().input)).resolves.toEqual({
      kind: 'interrupted',
    });
    expect(preparePage.mock.calls[0]?.[1].deadline).toBe(100);
    expect(rpc.mock.calls).toEqual([claimCall, scopeCall, quotaCall]);
    expect(sendPage).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
