import { expect, it, vi } from 'vitest';
import type { ExperienceContext } from './authorization';
import { startBuildQualificationAttempt } from './build-qualification-attempt';
import { claimPilotBuildLease } from './pilot-build-lease';

vi.mock('./pilot-build-lease', () => ({ claimPilotBuildLease: vi.fn() }));

const job = { id: 'synthetic-job', attempt_nonce: 'synthetic-attempt' };
const result = { output: {}, jobId: 'synthetic-runner', wallMs: 123 };
const args = {
  p_merchant: 'synthetic-merchant',
  p_connection: 'synthetic-connection',
  p_version: 1,
  p_job: job.id,
  p_attempt: job.attempt_nonce,
};
function fixture() {
  const rpc = vi.fn(async () => ({ error: null, data: true }));
  const ctx = {
    supabase: { rpc },
    merchantId: args.p_merchant,
    actorUserId: 'synthetic-owner',
    identity: {
      connectionId: args.p_connection,
      grantVersion: args.p_version,
    },
  } as unknown as ExperienceContext;
  return { ctx, rpc };
}

it('preserves the ordinary claim, executor, and attempt-failure RPC', async () => {
  const { ctx, rpc } = fixture();
  const execute = vi.fn(async () => result);
  const attempt = await startBuildQualificationAttempt(ctx, job, { execute });
  expect(attempt.execute).toBe(execute);
  expect(attempt.lease).toBeUndefined();
  expect(attempt.createPerformanceExecutor()).toBeUndefined();
  await attempt.fail();
  expect(rpc.mock.calls).toEqual([
    ['experience_claim_build', args],
    ['experience_fail_build', args],
  ]);
});

it('requeues only a stopped pilot attempt after a runner busy rejection', async () => {
  const { ctx, rpc } = fixture();
  const controller = new AbortController();
  const stop = vi.fn(async () => controller.abort());
  vi.mocked(claimPilotBuildLease).mockResolvedValueOnce({
    signal: controller.signal,
    stop,
  });
  const attempt = await startBuildQualificationAttempt(ctx, job, {
    executePilot: vi.fn(async () => result),
  });
  await attempt.yieldBusy?.();
  expect(stop).toHaveBeenCalledBefore(rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'experience_yield_pilot_build',
    args
  );
});

it('fences pilot execution, links optional performance work, and stops before marking failed', async () => {
  const { ctx, rpc } = fixture();
  const controller = new AbortController();
  const stop = vi.fn(async () => controller.abort());
  vi.mocked(claimPilotBuildLease).mockResolvedValueOnce({
    signal: controller.signal,
    stop,
  });
  const executePilot = vi.fn(async (_kind, _payload, _signal) => result);
  const attempt = await startBuildQualificationAttempt(ctx, job, {
    executePilot,
  });
  expect(claimPilotBuildLease).toHaveBeenCalledWith(ctx, job);
  const payload = { manifest: 'synthetic' };
  await expect(attempt.execute('capture', payload)).resolves.toEqual(result);
  expect(executePilot).toHaveBeenLastCalledWith(
    'capture',
    payload,
    controller.signal
  );
  await expect(
    attempt.createPerformanceExecutor()?.('performance', payload)
  ).resolves.toEqual(result);
  const performanceSignal = executePilot.mock.lastCall?.[2];
  expect(performanceSignal).toBeInstanceOf(AbortSignal);
  expect(performanceSignal).toBe(controller.signal);
  expect(rpc).not.toHaveBeenCalled();

  await attempt.fail();
  expect(stop).toHaveBeenCalledBefore(rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('experience_fail_build', args);
  expect(performanceSignal?.aborted).toBe(true);
  await expect(attempt.execute('capture', payload)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(executePilot).toHaveBeenCalledTimes(2);
});

it('waits for an in-flight performance runner job before enforcing its optional deadline', async () => {
  const { ctx } = fixture();
  const controller = new AbortController();
  vi.mocked(claimPilotBuildLease).mockResolvedValueOnce({
    signal: controller.signal,
    stop: vi.fn(async () => controller.abort()),
  });
  let now = 1_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  let finishPerformance: (() => void) | undefined;
  const executePilot = vi.fn(async (kind: string, _payload, signal) => {
    if (kind === 'performance') {
      await new Promise<void>((resolve) => {
        finishPerformance = resolve;
      });
    }
    expect(signal).toBe(controller.signal);
    expect(signal.aborted).toBe(false);
    return result;
  });
  try {
    const attempt = await startBuildQualificationAttempt(ctx, job, {
      executePilot,
    });
    const performance = attempt.createPerformanceExecutor();
    const sample = performance?.('performance', {});
    await vi.waitFor(() => expect(finishPerformance).toBeTypeOf('function'));
    now += 300_001;
    expect(controller.signal.aborted).toBe(false);
    finishPerformance?.();
    await expect(sample).rejects.toThrow('PERFORMANCE_TIMEOUT');
    await expect(performance?.('performance', {})).rejects.toThrow(
      'PERFORMANCE_TIMEOUT'
    );
    expect(executePilot).toHaveBeenCalledTimes(1);
    await expect(attempt.execute('capture', {})).resolves.toEqual(result);
    expect(executePilot).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});
