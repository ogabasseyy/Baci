import { describe, expect, it, vi } from 'vitest';
import { runDeferredAnalytics } from './run-deferred-analytics';

describe('runDeferredAnalytics', () => {
  it('runs the deferred analytics task and logs load errors without rejecting', async () => {
    const task = vi.fn().mockResolvedValueOnce(undefined);
    await expect(runDeferredAnalytics(task, 'completion')).resolves.toBeUndefined();
    expect(task).toHaveBeenCalledOnce();

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('chunk timeout');
    await expect(
      runDeferredAnalytics(async () => {
        throw failure;
      }, 'failure')
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to load failure analytics chunk:',
      failure
    );
    errorSpy.mockRestore();
  });
});
