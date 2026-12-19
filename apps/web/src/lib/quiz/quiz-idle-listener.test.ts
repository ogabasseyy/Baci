import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQuizIdleListener } from './quiz-idle-listener';

function setup(mode = 'idle') {
  const db = Object.assign(new EventEmitter(), {
    connect: vi.fn().mockResolvedValue(undefined),
    end: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue({ rows: [{ mode }] }),
  });
  const factory = vi.fn(() => db);
  const listener = createQuizIdleListener(factory);
  const wake = () => db.emit('notification', { channel: 'baci_quiz_wake_v1' });
  return { db, listener, wake, factory };
}
afterEach(() => vi.useRealTimers());

describe('quiz idle listener', () => {
  it('commits LISTEN before sweeping and does no idle polling until a committed wake', async () => {
    vi.useFakeTimers();
    const { db, listener, wake } = setup();
    await listener.beforeSweep();
    expect(db.query).toHaveBeenCalledWith('LISTEN baci_quiz_wake_v1');
    let done = false;
    const waiting = listener.afterSweep(true).then((slept) => {
      done = true;
      return slept;
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(done).toBe(false);
    expect(db.query).toHaveBeenCalledTimes(2);
    wake();
    expect(await waiting).toBe(true);
    await listener.close();
  });
  it('does not drop a wake during a sweep or the park query', async () => {
    const { db, listener, wake } = setup();
    await listener.beforeSweep();
    wake();
    expect(await listener.afterSweep(true)).toBe(false);
    await listener.beforeSweep();
    db.query.mockImplementationOnce(async () => {
      wake();
      return { rows: [{ mode: 'idle' }] };
    });
    expect(await listener.afterSweep(true)).toBe(false);
  });
  it.each([
    'busy',
    'unexpected',
    null,
  ])('keeps processing when state is %s', async (mode) => {
    const { listener } = setup(String(mode));
    await listener.beforeSweep();
    expect(await listener.afterSweep(true)).toBe(false);
  });
  it('never parks after a failed or incomplete sweep', async () => {
    const { listener, db } = setup();
    await listener.beforeSweep();
    expect(await listener.afterSweep(false)).toBe(false);
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  it('releases the waiter on disconnect and falls back while reconnecting', async () => {
    const { listener, db, factory } = setup();
    await listener.beforeSweep();
    const pending = listener.afterSweep(true);
    await Promise.resolve();
    db.emit('error', new Error('broken'));
    await pending;
    await listener.beforeSweep();
    expect(await listener.afterSweep(true)).toBe(false);
    expect(factory).toHaveBeenCalledTimes(1);
  });
  it('keeps the original cadence on missing migration or unavailable listener', async () => {
    const { listener, db } = setup();
    db.query.mockRejectedValueOnce(new Error('offline'));
    await listener.beforeSweep();
    expect(await listener.afterSweep(true)).toBe(false);
    expect(db.end).toHaveBeenCalled();
  });
});
