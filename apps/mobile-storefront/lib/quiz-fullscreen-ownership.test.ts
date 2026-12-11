import { describe, expect, it } from '@jest/globals';
import {
  claimQuizRewardedBreakdownFlow,
  isQuizRewardedFlowActive,
  resetQuizFullscreenOwnershipForTests,
  setQuizRewardedFlowActive,
} from './quiz-fullscreen-ownership';

describe('quiz-fullscreen-ownership', () => {
  it('tracks and resets rewarded fullscreen ownership', () => {
    resetQuizFullscreenOwnershipForTests();
    expect(isQuizRewardedFlowActive()).toBe(false);

    setQuizRewardedFlowActive(true);
    expect(isQuizRewardedFlowActive()).toBe(true);

    resetQuizFullscreenOwnershipForTests();
    expect(isQuizRewardedFlowActive()).toBe(false);
  });

  it('isolates a breakdown claim from stale badge and breakdown cleanup', () => {
    resetQuizFullscreenOwnershipForTests();
    const first = claimQuizRewardedBreakdownFlow();
    expect(first).not.toBeNull();
    setQuizRewardedFlowActive(false);
    expect(isQuizRewardedFlowActive()).toBe(true);
    expect(claimQuizRewardedBreakdownFlow()).toBeNull();

    first?.();
    const second = claimQuizRewardedBreakdownFlow();
    expect(second).not.toBeNull();
    first?.();
    expect(isQuizRewardedFlowActive()).toBe(true);
    second?.();
    expect(isQuizRewardedFlowActive()).toBe(false);
  });
});
