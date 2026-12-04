import { expect, it, vi } from 'vitest';
import { settleBuildFailure } from './settle-build-failure';

it('yields only a pilot runner-busy attempt for retry', async () => {
  const yieldBusy = vi.fn(async () => undefined);
  const fail = vi.fn(async () => undefined);
  await expect(
    settleBuildFailure(Error('RUNNER_BUSY'), true, yieldBusy, fail)
  ).rejects.toThrow('BUILD_BUSY');
  expect(yieldBusy).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
});

it('fails ordinary builds and other pilot errors', async () => {
  const yieldBusy = vi.fn(async () => undefined);
  const fail = vi.fn(async () => undefined);
  await expect(
    settleBuildFailure(Error('RUNNER_BUSY'), false, undefined, fail)
  ).rejects.toThrow('RUNNER_BUSY');
  await expect(
    settleBuildFailure(Error('BUILD_FAILED'), true, yieldBusy, fail)
  ).rejects.toThrow('BUILD_FAILED');
  expect(fail).toHaveBeenCalledTimes(2);
  expect(yieldBusy).not.toHaveBeenCalled();
});
