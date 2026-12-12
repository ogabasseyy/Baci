// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import type { OwnerRequestContext } from '@/lib/experience/authorization';
import { claimPilotBuildLease } from '@/lib/experience/pilot-build-lease';
import { createPilotBuildHandoff } from './build-handoff';

// Vitest's fake clock only controls the global timer, not timers/promises.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, _: unknown, { signal }: { signal: AbortSignal }) =>
    new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(Error('aborted'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal.addEventListener('abort', abort, { once: true });
    }),
}));
afterEach(() => {
  vi.useRealTimers();
});

const input = { jobId: 'synthetic-job', idempotencyKey: 'synthetic-key' };
const job = { id: input.jobId, attempt_nonce: 'synthetic-attempt' };
const result = { buildId: 'synthetic-build', buildDigest: 'a'.repeat(64) };

function fixture() {
  const request = new AbortController();
  const claim = Promise.withResolvers<boolean>();
  const finish = Promise.withResolvers<void>();
  let revoked = false;
  const rpc = vi.fn((_name, args) => ({
    abortSignal: async (signal: AbortSignal) => {
      const data = args.p_claim ? await claim.promise : !revoked;
      signal.throwIfAborted();
      return { data, error: null };
    },
  }));
  const ctx = {
    signal: request.signal,
    merchantId: 'synthetic-merchant',
    identity: { connectionId: 'synthetic-connection', grantVersion: 1 },
    supabase: { rpc },
  } as unknown as OwnerRequestContext;
  const aborted = vi.fn();
  const finalize = vi.fn(async (context: OwnerRequestContext) => {
    const lease = await claimPilotBuildLease(
      { ...context, actorUserId: 'synthetic-owner' },
      job
    );
    lease.signal.addEventListener('abort', () => {
      aborted();
      finish.resolve();
    });
    try {
      await finish.promise;
      lease.signal.throwIfAborted();
      return result;
    } finally {
      await lease.stop();
    }
  });
  return {
    request,
    claim,
    finish,
    ctx,
    rpc,
    aborted,
    finalize,
    revoke: () => {
      revoked = true;
    },
    builds: createPilotBuildHandoff(finalize),
  };
}

it('acknowledges only a confirmed claim and keeps renewing past the five-minute HTTP disconnect', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const ack = vi.fn();
  const pending = f.builds.start(f.ctx, input).then(ack);
  await vi.advanceTimersByTimeAsync(1);
  expect(ack).not.toHaveBeenCalled();
  f.claim.resolve(true);
  await pending;
  expect(ack).toHaveBeenCalledWith(
    expect.objectContaining({
      jobId: input.jobId,
      status: 'running',
      poll: 'get_experience_operation',
    })
  );
  await vi.advanceTimersByTimeAsync(300_000);
  f.request.abort();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(f.aborted).not.toHaveBeenCalled();
  expect(f.rpc).toHaveBeenCalledTimes(3);
  await expect(f.builds.start(f.ctx, input)).rejects.toThrow();
  expect(f.finalize).toHaveBeenCalledOnce();
  f.revoke();
  await vi.advanceTimersByTimeAsync(180_000);
  expect(f.aborted).toHaveBeenCalledOnce();
  await f.builds.close();
});

it('preserves cancellation before claim and rejects denied claims without an acknowledgement', async () => {
  const f = fixture();
  const started = f.builds.start(f.ctx, input);
  f.request.abort();
  f.claim.resolve(true);
  await expect(started).rejects.toThrow();
  await f.builds.close();
  const denied = fixture();
  denied.claim.resolve(false);
  await expect(denied.builds.start(denied.ctx, input)).rejects.toThrow(
    'BUILD_FAILED'
  );
  await denied.builds.close();
});

it('bounds admission and drains the active attempt on shutdown', async () => {
  const f = fixture();
  f.claim.resolve(true);
  await f.builds.start(f.ctx, input);
  await expect(f.builds.start(f.ctx, input)).rejects.toThrow('BUILD_BUSY');
  expect(f.finalize).toHaveBeenCalledOnce();
  await f.builds.close();
  expect(f.aborted).toHaveBeenCalledOnce();
  await expect(f.builds.start(f.ctx, input)).rejects.toThrow('UNAVAILABLE');
});

it('returns the original result when a finalized job is recovered without a claim', async () => {
  const f = fixture();
  f.finalize.mockResolvedValueOnce(result);
  await expect(f.builds.start(f.ctx, input)).resolves.toEqual(result);
  await f.builds.close();
});
