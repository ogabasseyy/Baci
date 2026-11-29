import type { ApplyPaidOrderSideEffectsResult } from '@/lib/payments/apply-paid-order-side-effects';

type SideEffectOutcome = Pick<
  ApplyPaidOrderSideEffectsResult,
  'failedSteps' | 'incompleteSkippedSteps'
>;

/**
 * True when any side-effect step is still owed: it failed in this pass, or
 * its claim was refused while the row was not `completed` (a failed step
 * inside its retry backoff, another worker mid-flight, or the attempt cap).
 * A refused claim on a `completed` row is the only skip that counts as done.
 */
export function hasIncompleteSideEffects(result: SideEffectOutcome): boolean {
  return (
    result.failedSteps.length > 0 ||
    (result.incompleteSkippedSteps?.length ?? 0) > 0
  );
}
