import type { OxygenEligibilityProgress } from './eligibility-progress';

export interface OxygenBankLinkingPendingInput {
  identityComplete: boolean;
  eligible?: boolean;
  eligibilityStatus?: string;
  eligibilityProgress?: OxygenEligibilityProgress;
  bankStatus?: string;
}

/**
 * Shared predicate deciding when Oxygen eligibility is waiting on the
 * customer's emailed bank-statement linking action rather than an active check.
 */
export function isOxygenBankLinkingPending({
  identityComplete,
  eligible,
  eligibilityStatus,
  eligibilityProgress,
  bankStatus,
}: OxygenBankLinkingPendingInput): boolean {
  return Boolean(
    identityComplete &&
      !eligible &&
      eligibilityStatus === 'pending' &&
      !eligibilityProgress &&
      bankStatus === 'NOT_DONE'
  );
}
