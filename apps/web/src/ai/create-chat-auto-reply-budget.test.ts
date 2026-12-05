import { afterEach, expect, it, vi } from 'vitest';
import { createChatAutoReplyBudget } from './create-chat-auto-reply-budget';

afterEach(() => vi.useRealTimers());

it('shares one deadline across lookup and generation', async () => {
  vi.useFakeTimers();
  const deadline = Date.now() + 3000;
  const budget = createChatAutoReplyBudget(deadline);
  expect(budget.phoneDeadline).toBe(deadline);
  expect(budget.wishDeadline).toBe(deadline);

  await vi.advanceTimersByTimeAsync(2900);
  expect(budget.generationTime()).toBe(100);
  const lookup = budget.lookup(new Promise(() => {}));
  const rejection = expect(lookup).rejects.toThrow('Lookup timed out');
  await vi.advanceTimersByTimeAsync(100);
  await rejection;
  expect(budget.generationTime()).toBe(0);
});
