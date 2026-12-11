import { oxygenExistingBvnCode } from '@baci/shared/oxygen';
import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import { normalizedOxygenProviderMessage } from './provider-message';

export { oxygenExistingBvnCode };
export const oxygenExistingBvnMessage =
  'Oxygen found an existing BVN profile that cannot finish selfie verification on this application. Choose another payment method or contact support.';

export class OxygenExistingBvnPreflightError extends Error {
  readonly code = oxygenExistingBvnCode;
  readonly dispatchState = 'not_dispatched' as const;
  constructor() {
    super(oxygenExistingBvnMessage);
  }
}

export function oxygenExistingBvnRejection(
  diagnostic: Pick<
    OxygenProviderDiagnostic,
    'operation' | 'httpStatus' | 'outcome' | 'providerMessage'
  >
): boolean {
  return (
    diagnostic.operation === 'selfie' &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    normalizedOxygenProviderMessage(diagnostic) === 'bvn already exists'
  );
}

export interface OxygenExistingBvnReportRow {
  workflowId: string;
  applicationReference?: string | null;
  action?: string | null;
  status?: string | null;
  diagnostic: Pick<
    OxygenProviderDiagnostic,
    'operation' | 'httpStatus' | 'outcome' | 'providerMessage'
  >;
}

export function hasOxygenExistingBvnReport(
  reports: readonly OxygenExistingBvnReportRow[],
  workflowId: string,
  applicationReference: string
): boolean {
  return reports.some(
    (row) =>
      row.workflowId === workflowId &&
      row.applicationReference === applicationReference &&
      row.action === 'selfie_link' &&
      row.status === 'failed' &&
      oxygenExistingBvnRejection(row.diagnostic)
  );
}
