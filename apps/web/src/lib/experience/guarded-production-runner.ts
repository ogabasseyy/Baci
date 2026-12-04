import type { createRunnerExecutor } from '../../../tools/experience-runner/runner-transport';

export function guardProductionRunner(
  isActive: () => boolean,
  execute: ReturnType<typeof createRunnerExecutor>
): ReturnType<typeof createRunnerExecutor> {
  return async (kind, payload, signal) => {
    if (!isActive()) throw Error('PROFILE_DISABLED');
    const result = await execute(kind, payload, signal);
    if (!isActive()) throw Error('PROFILE_DISABLED');
    return result;
  };
}
