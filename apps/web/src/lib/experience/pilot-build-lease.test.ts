import { setTimeout } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import type { ExperienceContext } from './authorization';
import { claimPilotBuildLease } from './pilot-build-lease';

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }));

function fixture(signal: AbortSignal) {
  const rpc = vi.fn();
  const renewed = Promise.withResolvers<void>();
  const timer = Promise.withResolvers<void>();
  const scheduled = Promise.withResolvers<void>();
  const sleep = vi.mocked(setTimeout);
  sleep.mockReset().mockImplementationOnce(async (_ms, _value, options) => {
    options?.signal?.addEventListener(
      'abort',
      () => timer.reject(Error('aborted')),
      {
        once: true,
      }
    );
    scheduled.resolve();
    return timer.promise;
  });
  rpc.mockImplementation((_name, args) => ({
    abortSignal: async () => {
      if (!args.p_claim) renewed.resolve();
      return { data: args.p_claim, error: null };
    },
  }));
  const ctx = {
    supabase: { rpc },
    merchantId: 'fixture-merchant',
    actorUserId: 'fixture-owner',
    identity: { connectionId: 'fixture-connection', grantVersion: 1 },
    signal,
  } as unknown as ExperienceContext;
  return { ctx, rpc, timer, renewed, scheduled };
}

const job = { id: 'fixture-job', attempt_nonce: 'fixture-attempt' };

it('claims and renews only the same attempt, then aborts on a lost lease', async () => {
  const f = fixture(new AbortController().signal);
  const lease = await claimPilotBuildLease(f.ctx, job);
  await f.scheduled.promise;
  expect(setTimeout).toHaveBeenCalledWith(180_000, undefined, {
    signal: lease.signal,
    ref: false,
  });
  const aborted = Promise.withResolvers<void>();
  lease.signal.addEventListener('abort', () => aborted.resolve(), {
    once: true,
  });
  f.timer.resolve();
  await f.renewed.promise;
  await aborted.promise;
  await lease.stop();
  expect(f.rpc.mock.calls).toEqual(
    [true, false].map((claim) => [
      'experience_lease_pilot_build',
      {
        p_merchant: f.ctx.merchantId,
        p_connection: f.ctx.identity?.connectionId,
        p_version: 1,
        p_job: job.id,
        p_attempt: job.attempt_nonce,
        p_claim: claim,
      },
    ])
  );
});

it('does not renew after a caller disconnects', async () => {
  const caller = new AbortController();
  const f = fixture(caller.signal);
  const lease = await claimPilotBuildLease(f.ctx, job);
  await f.scheduled.promise;
  caller.abort();
  await lease.stop();
  expect(lease.signal.aborted).toBe(true);
  expect(f.rpc).toHaveBeenCalledOnce();
});
