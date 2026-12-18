import {
  oxygenBankStatementUnconfirmedDescription,
  oxygenPendingBankLinkingCopy,
  oxygenUnconfirmedBankRecovery,
} from '@baci/shared/oxygen';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

/** Supporting copy for each guided Oxygen verification state. */
export function oxygenVerificationDescription(input: {
  selfie: boolean;
  queuedNin: boolean;
  retryStatus: boolean;
  ninPending: boolean;
  bankPending: boolean;
  checking: boolean;
  identityComplete: boolean;
  selfieConfirmed: boolean;
  bvnDone: boolean;
  eligibilityFailed: boolean;
  eligibilityFailureReason?: OxygenRuntimeSnapshot['state']['eligibilityFailureReason'];
  eligibilityFailureExplanation?: OxygenRuntimeSnapshot['state']['eligibilityFailureExplanation'];
  bankUnconfirmed?: boolean;
  bankStatementEmailPending?: boolean;
  bankStatementAwaitingConfirmation?: boolean;
  review: boolean;
}): string {
  if (input.selfie)
    return 'Opening Oxygen’s secure camera check. We’ll continue automatically when your selfie is confirmed.';
  if (input.queuedNin)
    return 'Continue your saved identity check. If it has already started, we’ll check its status.';
  if (input.retryStatus)
    return 'We couldn’t confirm your saved status. Check for an update to continue.';
  if (input.ninPending)
    return 'Your eligibility check is complete. We’re finishing your identity verification before showing your payment plans.';
  if (input.bankPending)
    return 'Your identity checks are complete. Oxygen has not confirmed your bank account yet. Your progress is saved.';
  if (input.checking) {
    if (input.identityComplete)
      return 'We’re checking your available payment options with Oxygen.';
    if (input.selfieConfirmed)
      return 'Your selfie is confirmed. We’re updating your identity checks with Oxygen.';
    return input.bvnDone
      ? 'Getting Oxygen’s secure camera check ready for you.'
      : 'We’re confirming your BVN with Oxygen.';
  }
  if (input.eligibilityFailed) {
    if (input.eligibilityFailureReason === 'financial_details_mismatch') {
      return 'Oxygen says your financial details do not match. Please contact your bank to check and update your details, or contact support for help. Then try again.';
    }
    if (input.eligibilityFailureExplanation) {
      return `${input.eligibilityFailureExplanation} Try again, or contact support for help. Your progress is saved.`;
    }
    if (input.identityComplete && input.bankUnconfirmed)
      return oxygenUnconfirmedBankRecovery;
    return 'Oxygen couldn’t complete the check. Try again, or contact support for help. Your progress is saved.';
  }
  if (input.bankStatementEmailPending)
    return oxygenPendingBankLinkingCopy.description;
  if (input.bankStatementAwaitingConfirmation)
    return oxygenBankStatementUnconfirmedDescription;
  if (input.review)
    return 'Oxygen is still processing your check. Your details are saved, and you can check again when you’re ready.';
  if (input.identityComplete)
    return 'We’re checking your available payment options with Oxygen.';
  if (input.selfieConfirmed)
    return 'Your selfie is confirmed. We’re updating your identity checks with Oxygen.';
  return input.bvnDone
    ? 'Getting Oxygen’s secure camera check ready for you.'
    : 'We’re confirming your BVN with Oxygen.';
}
