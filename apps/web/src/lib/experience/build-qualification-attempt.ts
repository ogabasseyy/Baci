import {
  type QualificationExecutor,
  runLocalQualification,
} from '../../../tools/experience-runner/local-oci-executor';
import { type ExperienceContext, ownerRpcArgs } from './authorization';
import type { ExperienceBuildDependencies } from './local-build-supervisor-types';
import { claimPilotBuildLease } from './pilot-build-lease';

export async function startBuildQualificationAttempt(
  ctx: ExperienceContext,
  job: { id: string; attempt_nonce: string },
  deps: Pick<ExperienceBuildDependencies, 'execute' | 'executePilot'>
) {
  const args = {
    ...ownerRpcArgs(ctx),
    p_job: job.id,
    p_attempt: job.attempt_nonce,
  };
  const failBuild = async () => {
    await ctx.supabase.rpc('experience_fail_build', args);
  };
  const pilot = deps.executePilot;
  if (!pilot) {
    const claim = await ctx.supabase.rpc('experience_claim_build', args);
    if (claim.error) throw Error('BUILD_FAILED');
    return {
      lease: undefined,
      execute: deps.execute ?? runLocalQualification,
      createPerformanceExecutor: () => undefined,
      fail: failBuild,
    };
  }
  const lease = await claimPilotBuildLease(ctx, job);
  const yieldBusy = async () => {
    await lease.stop();
    const result = await ctx.supabase.rpc('experience_yield_pilot_build', args);
    if (result.error || result.data !== true) throw Error('BUILD_FAILED');
  };
  const execute: QualificationExecutor = async (kind, payload) => {
    lease.signal.throwIfAborted();
    const result = await pilot(kind, payload, lease.signal);
    lease.signal.throwIfAborted();
    return result;
  };
  const createPerformanceExecutor = (): QualificationExecutor => {
    const deadline = Date.now() + 300_000;
    return async (kind, payload) => {
      lease.signal.throwIfAborted();
      if (Date.now() >= deadline) throw Error('PERFORMANCE_TIMEOUT');
      // Let an accepted runner job settle before optional sampling stops.
      // Aborting only its HTTP request leaves the runner busy for required proofs.
      const result = await execute(kind, payload);
      if (Date.now() >= deadline) throw Error('PERFORMANCE_TIMEOUT');
      return result;
    };
  };
  return {
    lease,
    execute,
    createPerformanceExecutor,
    yieldBusy,
    async fail() {
      await lease.stop();
      await failBuild();
    },
  };
}
