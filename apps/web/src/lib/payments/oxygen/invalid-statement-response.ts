/** Customer-safe copy for the observed eligibility invalid-statement rejection. */
import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import { normalizedOxygenProviderMessage } from './provider-message';

export const oxygenInvalidStatementResponseMessage =
  'Oxygen couldn’t read your bank statement response right now. Wait a moment and check again, or link a different bank account using the email Oxygen sent you.';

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
