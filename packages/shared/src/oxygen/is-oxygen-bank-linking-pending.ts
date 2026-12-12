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

/**
 * Shared predicate deciding when Oxygen reports active bank-statement progress
 * while KYC still shows `bank_status === 'NOT_DONE'`, so UI keeps email guidance
 * visible alongside the statement status heading.
 */
export function isOxygenBankStatementAwaitingConfirmation({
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
      eligibilityProgress === 'bank_statement' &&
      bankStatus === 'NOT_DONE'
  );
}
