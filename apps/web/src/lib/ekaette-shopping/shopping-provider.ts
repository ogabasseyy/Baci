import { AsyncLocalStorage } from 'node:async_hooks';
import type { OpenAIProvider } from '@ai-sdk/openai';
import type { Advice } from './private-interpretation';

// One default provider per request so planner, research and synthesis share
// a successful credential failover. No provider lives in a chat checkpoint.
const current = new AsyncLocalStorage<{
  provider?: OpenAIProvider;
  advice?: Advice;
}>();
function runInScope<T>(run: () => T): T {
  return current.run({}, run);
}
function getProvider(create: () => OpenAIProvider) {
  const turn = current.getStore();
  if (!turn) return create();
  turn.provider ??= create();
  return turn.provider;
}

export const shoppingProvider = {
  run: runInScope,
  get: getProvider,
  advice: () => current.getStore()?.advice,
  setAdvice(advice: Advice) {
    const turn = current.getStore();
    if (turn) turn.advice = advice;
  },
};
