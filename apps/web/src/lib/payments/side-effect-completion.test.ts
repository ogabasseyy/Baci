import { describe, expect, it } from 'vitest';
import { hasIncompleteSideEffects } from './side-effect-completion';

describe('hasIncompleteSideEffects', () => {
  it('is false when nothing failed and every skip was already completed', () => {
    expect(
      hasIncompleteSideEffects({ failedSteps: [], incompleteSkippedSteps: [] })
    ).toBe(false);
  });

  it('is true when a step failed in this pass', () => {
    expect(
      hasIncompleteSideEffects({
        failedSteps: [{ step: 'merchant_settlement', error: 'boom' }],
        incompleteSkippedSteps: [],
      })
    ).toBe(true);
  });

  it('is true when a skipped step is still in its retry backoff', () => {
    expect(
      hasIncompleteSideEffects({
        failedSteps: [],
        incompleteSkippedSteps: ['paid_email'],
      })
    ).toBe(true);
  });

  it('treats a result without the incomplete list as failed-steps only', () => {
    expect(hasIncompleteSideEffects({ failedSteps: [] })).toBe(false);
  });
});
