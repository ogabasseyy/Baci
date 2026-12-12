import { expect, it, vi } from 'vitest';
import { withChatDeadline } from './with-chat-deadline';

it('returns the fallback for stalled work and clears timers after success', async () => {
  vi.useFakeTimers();
  try {
    expect(await withChatDeadline(Promise.resolve('ok'), 10, 'fallback')).toBe(
      'ok'
    );
    expect(vi.getTimerCount()).toBe(0);
    const result = withChatDeadline(
      new Promise<string>(() => {}),
      10,
      'fallback'
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe('fallback');
  } finally {
    vi.useRealTimers();
  }
});
