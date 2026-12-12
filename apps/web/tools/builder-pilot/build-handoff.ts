import type { OwnerRequestContext } from '@/lib/experience/authorization';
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
  return {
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
      const run = async () => {
        try {
          signal.throwIfAborted();
          const completed = await finalize(
            {
              ...ctx,
              signal,
              onPilotClaimed() {
                detach();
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
          response.resolve(completed);
        } catch (error) {
          // The supervisor settles claimed attempts in the database. After
          // acknowledgement clients read that outcome via the operation tool.
          response.reject(error);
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
