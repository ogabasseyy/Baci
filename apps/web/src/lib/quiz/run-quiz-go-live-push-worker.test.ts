import { describe, expect, it, vi } from 'vitest';
import { createQuizGoLivePushWorker } from './run-quiz-go-live-push-worker';

describe('quiz go-live push worker', () => {
  it('checks idle work at most once a minute and wakes on an event change', async () => {
    let time = 0;
    const drain = vi
      .fn()
      .mockResolvedValue({ claimed: 0, failedCompletions: 0 });
    const run = createQuizGoLivePushWorker(drain, () => time, vi.fn());
    await run(false, undefined);
    time = 5_000;
    await run(false, undefined);
    expect(drain).toHaveBeenCalledTimes(1);
    await run(true, undefined);
    expect(drain).toHaveBeenCalledTimes(2);
    time = 64_999;
    await run(false, undefined);
    expect(drain).toHaveBeenCalledTimes(2);
    time = 65_000;
    await run(false, undefined);
    expect(drain).toHaveBeenCalledTimes(3);
  });

  it('drains full batches without overlap and backs off when the RPC is missing', async () => {
    let time = 0;
    let resolve: (result: {
      claimed: number;
      failedCompletions: number;
    }) => void = () => {};
    const drain = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((settle) => {
            resolve = settle;
          })
      )
      .mockResolvedValue(null);
    const run = createQuizGoLivePushWorker(drain, () => time, vi.fn());
    const first = run(false, undefined);
    await run(true, undefined);
    expect(drain).toHaveBeenCalledTimes(1);
    resolve({ claimed: 50, failedCompletions: 0 });
    await first;
    time = 1_000;
    await run(false, undefined);
    expect(drain).toHaveBeenCalledTimes(2);
    time = 5_000;
    await run(true, undefined);
    expect(drain).toHaveBeenCalledTimes(2);
  });
});
