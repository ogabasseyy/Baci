import { setTimeout } from 'node:timers/promises';
import { type ExperienceContext, ownerRpcArgs } from './authorization';

const renewEveryMs = 3 * 60_000;
// The database hard cap is 55 minutes; keep a margin for settlement.
const attemptMs = 54 * 60_000;

export async function claimPilotBuildLease(
  ctx: ExperienceContext,
  job: { id: string; attempt_nonce: string }
) {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(attemptMs),
    ...(ctx.signal ? [ctx.signal] : []),
  ]);
  const renew = async (claim: boolean) => {
    signal.throwIfAborted();
    const result = await ctx.supabase
      .rpc('experience_lease_pilot_build', {
        ...ownerRpcArgs(ctx),
        p_job: job.id,
        p_attempt: job.attempt_nonce,
        p_claim: claim,
      })
      .abortSignal(signal);
    if (result.error || result.data !== true) throw Error('BUILD_FAILED');
  };
  try {
    await renew(true);
    ctx.onPilotClaimed?.();
  } catch (error) {
    controller.abort();
    throw error;
  }
  const heartbeat = (async () => {
    while (!signal.aborted) {
      await setTimeout(renewEveryMs, undefined, { signal, ref: false });
      await renew(false);
    }
  })().catch((error) => controller.abort(error));
  return {
    signal,
    async stop() {
      controller.abort();
      await heartbeat;
    },
  };
}
