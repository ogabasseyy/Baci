import {
  LOOKUP_DEADLINE_MS,
  withLookupDeadline,
} from './chat-auto-reply-shopping';

const WORK_BUDGET_MS = 30_000;
const GENERATION_BUDGET_MS = 20_000;
const PHONE_LOOKUP_BUDGET_MS = 10_500;
const SANTA_WISH_DEADLINE_OFFSET_MS = 24_000;

export function createChatAutoReplyBudget(deadlineMs?: number) {
  const startedAt = Date.now();
  const deadline = deadlineMs ?? startedAt + WORK_BUDGET_MS;
  const remaining = () => Math.max(0, deadline - Date.now());
  const lookupTime = () => Math.min(LOOKUP_DEADLINE_MS, remaining());
  return {
    lookup<T>(promise: Promise<T>) {
      return withLookupDeadline(promise, lookupTime());
    },
    request<T>(load: (signal: AbortSignal) => Promise<T>) {
      const timeout = lookupTime();
      if (timeout <= 0) return Promise.reject(new Error('Lookup timed out'));
      return withLookupDeadline(load(AbortSignal.timeout(timeout)), timeout);
    },
    generationTime: () => Math.min(GENERATION_BUDGET_MS, remaining()),
    phoneDeadline: Math.min(deadline, startedAt + PHONE_LOOKUP_BUDGET_MS),
    wishDeadline: Math.min(deadline, startedAt + SANTA_WISH_DEADLINE_OFFSET_MS),
  };
}
