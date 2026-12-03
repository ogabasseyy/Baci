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
  const execute: QualificationExecutor = async (kind, payload) => {
    lease.signal.throwIfAborted();
    const result = await pilot(kind, payload, lease.signal);
    lease.signal.throwIfAborted();
    return result;
  };
  const createPerformanceExecutor = (): QualificationExecutor => {
    const signal = AbortSignal.any([
      lease.signal,
      AbortSignal.timeout(300_000),
    ]);
    return (kind, payload) => pilot(kind, payload, signal);
  };
  return {
    lease,
    execute,
    createPerformanceExecutor,
    async fail() {
      await lease.stop();
      await failBuild();
    },
  };
}
