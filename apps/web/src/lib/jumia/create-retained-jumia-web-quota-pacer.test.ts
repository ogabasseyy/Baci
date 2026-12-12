import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRetainedJumiaWebQuotaPacer } from './create-retained-jumia-web-quota-pacer';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('retained Web quota pacer', () => {
  it('does not free a second turn when one reservation is settled twice', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const take = createRetainedJumiaWebQuotaPacer();
    const turn = () => take(controller.signal, () => 30_000);
    const settle = await turn();
    await Promise.all([turn(), turn(), turn()]);
    expect(settle).toBeTypeOf('function');
    settle?.();
    settle?.();
    let acquired = 0;
    const enter = async () => {
      if (await turn()) acquired++;
    };
    const waiting = Promise.all([enter(), enter()]);

    await vi.advanceTimersByTimeAsync(1250);
    expect(acquired).toBe(1);
    controller.abort();
    await waiting;
  });

  it('waits through a fractional boundary without scheduling a timer past the budget', async () => {
    vi.useFakeTimers();
    const initialWall = Date.now();
    let fraction = 0.25;
    vi.spyOn(performance, 'now').mockImplementation(
      () => Date.now() - initialWall + fraction
    );
    const { signal } = new AbortController();
    const take = createRetainedJumiaWebQuotaPacer();
    const turn = () => take(signal, () => 30_000 - performance.now());
    const settlements = await Promise.all([turn(), turn(), turn(), turn()]);
    for (const settle of settlements) settle?.();
    fraction = 0.5;

    // The next usable turn is 1249.75 ms away, but the timer rounds to 1250.
    await expect(take(signal, () => 1249.9)).resolves.toBeNull();
    let entered = false;
    const waiting = turn().then((settle) => {
      entered = settle !== null;
    });
    await vi.advanceTimersByTimeAsync(1249);
    expect(entered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(entered).toBe(true);
  });
});
