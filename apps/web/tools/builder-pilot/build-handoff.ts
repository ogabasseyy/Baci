import type { OwnerRequestContext } from '@/lib/experience/authorization';
import { safeExperienceError } from '@/lib/experience/safe-experience-error';
import type { ExperienceDispatcherDependencies } from '@/lib/experience/tool-dispatcher';

type Finalize = ExperienceDispatcherDependencies['finalizeBuild'];
type Running = {
  jobId: string;
  status: 'running';
  poll: 'get_experience_operation';
};

/** A single Contabo runner owns at most one supervised pilot build. The
 * database claim, not the HTTP response, transfers cancellation ownership. */
export function createPilotBuildHandoff(finalize: Finalize) {
  const shutdown = new AbortController();
  let active: Promise<void> | undefined;
  // Supplemental diagnostics only. Polling reauthorizes the owner and checks
  // durable job status before looking up a failure on this single pilot host.
  const failures = new Map<string, ReturnType<typeof safeExperienceError>>();
  const key = (merchantId: string, jobId: string) =>
    JSON.stringify([merchantId, jobId]);
  return {
    readFailure(merchantId: string, jobId: string) {
      return failures.get(key(merchantId, jobId));
    },
    async start(ctx: OwnerRequestContext, input: Parameters<Finalize>[1]) {
      if (shutdown.signal.aborted) throw Error('UNAVAILABLE');
      ctx.signal?.throwIfAborted();
      if (active) throw Error('BUILD_BUSY');
      const response = Promise.withResolvers<
        Running | Awaited<ReturnType<Finalize>>
      >();
      const admission = new AbortController();
      const cancel = () => admission.abort();
      const detach = () => ctx.signal?.removeEventListener('abort', cancel);
      ctx.signal?.addEventListener('abort', cancel, { once: true });
      const signal = AbortSignal.any([admission.signal, shutdown.signal]);
      let claimed = false;
      const jobKey = key(ctx.merchantId, input.jobId);
      const run = async () => {
        try {
          signal.throwIfAborted();
          const completed = await finalize(
            {
              ...ctx,
              signal,
              onPilotClaimed() {
                detach();
                failures.delete(jobKey);
                claimed = !signal.aborted;
                if (!signal.aborted)
                  response.resolve({
                    jobId: input.jobId,
                    status: 'running',
                    poll: 'get_experience_operation',
                  });
              },
            },
            input
          );
          // Existing finalized jobs can recover without claiming a new lease.
          if (!claimed) response.resolve(completed);
        } catch (error) {
          if (!claimed) {
            response.reject(error);
          } else {
            if (failures.size >= 128) {
              const oldest = failures.keys().next().value;
              if (oldest !== undefined) failures.delete(oldest);
            }
            failures.set(jobKey, safeExperienceError(error));
          }
        } finally {
          detach();
          active = undefined;
        }
      };
      active = Promise.resolve().then(run);
      return await response.promise;
    },
    async close() {
      shutdown.abort();
      await active;
    },
  };
}
