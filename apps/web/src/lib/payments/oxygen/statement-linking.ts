/** Customer-safe copy for the observed eligibility response; no private link is exposed. */
import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import { normalizedOxygenProviderMessage } from './provider-message';

export const oxygenStatementLinkSentCode = 'OXYGEN_STATEMENT_LINK_SENT';
export const oxygenStatementLinkSentMessage =
  'Oxygen sent bank-statement linking instructions to the applicant’s email. Check your email, then return here to check your payment options. Your application is saved.';
export const oxygenInvalidStatementResponseMessage =
  'Oxygen couldn’t read your bank statement response right now. Wait a moment and check again, or link a different bank account using the email Oxygen sent you.';

export function oxygenStatementLinkSentRejection(
  diagnostic: Pick<
    OxygenProviderDiagnostic,
    'operation' | 'httpStatus' | 'outcome' | 'providerMessage'
  >
): boolean {
  return (
    diagnostic.operation === 'eligibility' &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    normalizedOxygenProviderMessage(diagnostic) ===
      'we have sent the account linking details to link your account to your email'
  );
}

export function oxygenInvalidStatementResponseRejection(
  diagnostic: Pick<
    OxygenProviderDiagnostic,
    'operation' | 'httpStatus' | 'outcome' | 'providerMessage'
  >
): boolean {
  return (
    diagnostic.operation === 'eligibility' &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    normalizedOxygenProviderMessage(diagnostic) ===
      'invalid statement response received'
  );
}
