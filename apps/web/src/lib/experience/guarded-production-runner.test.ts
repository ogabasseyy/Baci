import { expect, it, vi } from 'vitest';
import { guardProductionRunner } from './guarded-production-runner';

it('forwards cancellation and output only while the production profile stays active', async () => {
  let active = true;
  const result = {
    output: { synthetic: true },
    jobId: 'synthetic-runner',
    wallMs: 1,
  };
  const execute = vi.fn(async () => result);
  const run = guardProductionRunner(() => active, execute);
  const signal = new AbortController().signal;
  await expect(run('compile', {}, signal)).resolves.toEqual(result);
  expect(execute).toHaveBeenCalledExactlyOnceWith('compile', {}, signal);

  execute.mockImplementationOnce(async () => {
    active = false;
    return result;
  });
  await expect(run('compile', {})).rejects.toThrow('PROFILE_DISABLED');
  await expect(run('compile', {})).rejects.toThrow('PROFILE_DISABLED');
  expect(execute).toHaveBeenCalledTimes(2);
});
