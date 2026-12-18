import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withinJumiaCreateDeadline } from './jumia-create-product-transport-deadline';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('withinJumiaCreateDeadline', () => {
  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])('skips the operation and timer for a budget of %s', async (deadline) => {
    const run = vi.fn(async () => 'unused');
    expect(
      await withinJumiaCreateDeadline(
        new AbortController().signal,
        deadline,
        () => 0,
        run
      )
    ).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not enter an operation after parent cancellation', async () => {
    const parent = new AbortController();
    parent.abort();
    const run = vi.fn(async () => 'unused');
    expect(
      await withinJumiaCreateDeadline(parent.signal, 100, () => 0, run)
    ).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('checks the clock again before starting the operation', async () => {
    const now = vi.fn(() => 100).mockReturnValueOnce(0);
    const run = vi.fn(async () => 'unused');
    expect(
      await withinJumiaCreateDeadline(
        new AbortController().signal,
        100,
        now,
        run
      )
    ).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [99, 'receipt'],
    [100, null],
  ] as const)('checks the deadline at completion time %s and cleans up', async (end, expected) => {
    let now = 0;
    const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    const run = vi.fn(async (_signal: AbortSignal) => {
      now = end;
      return 'receipt';
    });
    expect(
      await withinJumiaCreateDeadline(
        new AbortController().signal,
        100,
        () => now,
        run
      )
    ).toBe(expected);
    expect(vi.getTimerCount()).toBe(0);
    const onOperationSignal = remove.mock.calls.filter(
      (_, index) => remove.mock.contexts[index] === run.mock.calls[0][0]
    );
    expect(onOperationSignal).toContainEqual(['abort', expect.any(Function)]);
  });

  it('times out a stalled operation, rounding the remaining timer budget up', async () => {
    const parent = new AbortController();
    const reply = Promise.withResolvers<string>();
    const run = vi.fn((_signal: AbortSignal) => reply.promise);
    const result = withinJumiaCreateDeadline(
      parent.signal,
      110.5,
      () => 100,
      run
    );
    const signal = run.mock.calls[0][0];

    await vi.advanceTimersByTimeAsync(10);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(await result).toBeNull();
    expect(parent.signal.aborted).toBe(false);
    reply.resolve('too late');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns promptly when the parent aborts even if an operation ignores its signal', async () => {
    const parent = new AbortController();
    const reply = Promise.withResolvers<string>();
    const run = vi.fn((_signal: AbortSignal) => reply.promise);
    const result = withinJumiaCreateDeadline(parent.signal, 100, () => 0, run);

    parent.abort();
    expect(run.mock.calls[0][0].aborted).toBe(true);
    expect(await result).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    reply.resolve('too late');
  });

  it('returns no provider detail and clears the timeout on rejection', async () => {
    const run = async () => {
      throw new Error('private provider detail');
    };
    expect(
      await withinJumiaCreateDeadline(
        new AbortController().signal,
        100,
        () => 0,
        run
      )
    ).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
