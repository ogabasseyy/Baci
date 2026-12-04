import { expect, it, vi } from 'vitest';
import {
  BATCH,
  INTEGRATION,
  OBSERVATION,
  ORIGIN,
} from './jumia-preflight-proof-observation.test-fixtures';
import {
  claim,
  epochId,
  type Local,
  mock,
  rpc,
  scenario,
} from './run-jumia-protected-preflight.test-fixtures';

it('does not acquire any authority by default, even with valid scheduler headers', async () => {
  const s = scenario();
  await expect(s.run(s.input)).resolves.toEqual({ kind: 'disabled' });
  expect(mock.cron).not.toHaveBeenCalled();
  expect(s.events).toEqual([]);
  expect(mock.signer).not.toHaveBeenCalled();
});

it('authenticates before reading capabilities or selecting enrollment', async () => {
  const s = scenario('enrollment');
  const getSender = vi.fn(() => s.send);
  Object.defineProperty(s.local, 'send', { get: getSender });
  s.input.headers.set('authorization', 'Bearer wrong');

  await expect(s.run(s.input, s.local)).resolves.toEqual({
    kind: 'unauthorized',
  });

  expect(getSender).not.toHaveBeenCalled();
  expect(s.selectEnrollmentIntegrationId).not.toHaveBeenCalled();
  expect(mock.signer).not.toHaveBeenCalled();
  expect(s.events).toEqual([]);
});

it.each([
  'mode',
  'environment',
  'deadline',
  'string deadline',
  'cancelled',
] as const)('accesses no scheduler authority with invalid %s', async (field) => {
  const s = scenario();
  const input =
    field === 'environment'
      ? ({ ...s.input, environment: 'live' } as unknown as typeof s.input)
      : s.input;
  const local =
    field === 'mode'
      ? ({ ...s.local, mode: 'all' } as unknown as Local)
      : s.local;
  if (field === 'deadline') input.budget.deadline = Number.POSITIVE_INFINITY;
  if (field === 'string deadline') {
    input.budget.deadline = '2000' as unknown as number;
  }
  if (field === 'cancelled') s.controller.abort();
  await expect(s.run(input, local)).resolves.toEqual({
    kind:
      field === 'mode'
        ? 'disabled'
        : field === 'environment'
          ? 'unavailable'
          : 'interrupted',
  });
  expect(mock.cron).not.toHaveBeenCalled();
  expect(s.events).toEqual([]);
});

it.each([
  'enrollment',
  'accepted-proof',
] as const)('uses the exact trusted %s path and one synthetic quota-admitted GET', async (mode) => {
  const s = scenario(mode);
  const enrollment = mode === 'enrollment';
  await expect(s.run(s.input, s.local)).resolves.toEqual({
    kind: enrollment ? 'enrolled' : 'stamped',
  });
  expect(s.events).toEqual([
    ...(enrollment ? [] : [rpc.candidate]),
    rpc.begin,
    rpc.credential,
    'key',
    rpc.reserve,
    'send',
    rpc.record,
    ...(enrollment ? [] : [rpc.stamp]),
  ]);
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.begin,
    { p_environment: 'staging', p_target_id: enrollment ? INTEGRATION : BATCH },
    expect.anything()
  );
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.credential,
    { p_observation_id: OBSERVATION, p_claim: null },
    expect.objectContaining({
      jumia_credential_read_context: 'observation',
      jumia_credential_read_grant_revision: '27',
    })
  );
  expect(s.send).toHaveBeenCalledExactlyOnceWith(
    `${ORIGIN}/shops`,
    expect.objectContaining({
      method: 'GET',
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer synthetic-access-token',
        Accept: 'application/json',
      },
    })
  );
});

it('prepares only the selected full claim, sends one page, and applies the original finish', async () => {
  const s = scenario('page');
  await expect(s.run(s.input, s.local)).resolves.toEqual({ kind: 'applied' });
  expect(s.events).toEqual([
    rpc.claim,
    rpc.scope,
    rpc.credential,
    'key',
    rpc.reserve,
    'send',
    rpc.finish,
  ]);
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.credential,
    { p_observation_id: null, p_claim: claim },
    expect.objectContaining({
      jumia_credential_read_context: 'claim',
      jumia_credential_read_epoch: epochId,
      jumia_credential_read_grant_revision: '27',
    })
  );
  expect(s.send).toHaveBeenCalledExactlyOnceWith(
    `${ORIGIN}/catalog/products?shopId=Shop-42&sellerSku=SKU%2F+%2B42&token=cursor%2B%2F`,
    expect.objectContaining({ method: 'GET', redirect: 'manual' })
  );
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.finish,
    { p_claim: claim, p_transition: { kind: 'absent' } },
    expect.anything()
  );
});

it('applies only the existing defer when the current claim revision rejects the read', async () => {
  const s = scenario('page');
  s.setRevision('28');
  await expect(s.run(s.input, s.local)).resolves.toEqual({ kind: 'applied' });
  expect(s.events).toEqual([rpc.claim, rpc.scope, rpc.credential, rpc.finish]);
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.finish,
    { p_claim: claim, p_transition: { kind: 'defer', delaySeconds: 30 } },
    expect.anything()
  );
});

it.each([
  ['during key read', false],
  ['while quota is in flight', true],
] as const)('honors an earlier traversal cutoff %s without a provider send', async (_when, reserveStarted) => {
  // SQL can return a traversal expiry earlier than both the full claim lease
  // and token TTL. Advance only the wall clock to that exact boundary.
  const pageScopeExpiresAt = '2026-12-03T09:00:01.500000+00:00';
  const expire = () => vi.setSystemTime(Date.parse(pageScopeExpiresAt));
  const s = scenario('page', {
    pageScopeExpiresAt,
    ...(reserveStarted ? { onReserveReply: expire } : { onKeyRead: expire }),
  });

  await expect(s.run(s.input, s.local)).resolves.toEqual({ kind: 'applied' });

  expect(s.events).toEqual([
    rpc.claim,
    rpc.scope,
    rpc.credential,
    'key',
    ...(reserveStarted ? [rpc.reserve] : []),
    rpc.finish,
  ]);
  expect(s.send).not.toHaveBeenCalled();
  expect(s.dispatch).toHaveBeenCalledWith(
    rpc.finish,
    { p_claim: claim, p_transition: { kind: 'defer', delaySeconds: 30 } },
    expect.anything()
  );
});

it('stops without key access or finish if the caller cancels during the claim credential read', async () => {
  const s = scenario('page');
  s.setOnCredentialRead(() => s.controller.abort());
  await expect(s.run(s.input, s.local)).resolves.toEqual({
    kind: 'interrupted',
  });
  expect(s.events).toEqual([rpc.claim, rpc.scope, rpc.credential]);
});

it('does not reserve quota or publish proof if the existing encryption key is unavailable', async () => {
  const s = scenario();
  mock.key.mockReturnValueOnce(undefined);
  await expect(s.run(s.input, s.local)).resolves.toEqual({
    kind: 'unavailable',
  });
  expect(s.events).toEqual([rpc.candidate, rpc.begin, rpc.credential]);
  expect(mock.key).toHaveBeenCalledOnce();
});

it('does not fall back to a global provider sender if the injected sender is missing', async () => {
  const s = scenario('page');
  const local = { mode: 'page' } as unknown as Local;
  await expect(s.run(s.input, local)).resolves.toEqual({ kind: 'unavailable' });
  expect(s.events).toEqual([]);
  expect(mock.signer).not.toHaveBeenCalled();
});

it('preserves unavailable proof when SQL selects no candidate without falling back to enrollment', async () => {
  const s = scenario();
  s.setReply(rpc.candidate, null);
  await expect(s.run(s.input, s.local)).resolves.toEqual({
    kind: 'unavailable',
  });
  expect(s.events).toEqual([rpc.candidate]);
});
