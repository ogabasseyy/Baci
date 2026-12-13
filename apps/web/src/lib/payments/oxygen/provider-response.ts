import 'server-only';
import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import {
  oxygenActiveLoanCode,
  oxygenStatementRequiredCode,
} from './booking-rejection';
import {
  oxygenExistingBvnCode,
  oxygenExistingBvnRejection,
} from './existing-bvn';
import { oxygenInvalidOtpCode } from './otp-rejection';
import { oxygenFailureMessage } from './provider-diagnostic';
import type { OxygenObservedResponse } from './response-evidence';
import {
  oxygenStatementLinkSentCode,
  oxygenStatementLinkSentRejection,
} from './statement-linking';

export type RecognizedOxygenRejectionCode =
  | typeof oxygenActiveLoanCode
  | typeof oxygenStatementRequiredCode
  | typeof oxygenStatementLinkSentCode
  | typeof oxygenInvalidOtpCode
  | typeof oxygenExistingBvnCode;

const otpValidationFailed = 'OTP validation failed. Please try again';

function isApprovalOtpMessage(message: string | null) {
  return message === 'Invalid OTP' || message === otpValidationFailed;
}

function asRecord(value: unknown) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function hasApprovalEvidence(
  data: Record<string, unknown>,
  explicitlyRejected: boolean
) {
  return (
    (typeof data.status === 'string' &&
      ['APPROVED', 'ACTIVATED'].includes(data.status.trim().toUpperCase())) ||
    data.status === true ||
    data.success === true ||
    Object.hasOwn(data, 'split_payment_link') ||
    Object.hasOwn(data, 'repayment_setup_link') ||
    (!explicitlyRejected && Object.hasOwn(data, 'loan_reference'))
  );
}

export function readApprovalOtpRejection(body: unknown) {
  const data = asRecord(body);
  if (!data || !isApprovalOtpMessage(oxygenFailureMessage(data))) return;
  const explicitlyRejected = data.status === false || data.success === false;
  if (hasApprovalEvidence(data, explicitlyRejected)) return;
  // Preserve ambiguous responses carrying booking evidence in an envelope.
  for (const key of ['data', 'result', 'booking', 'loan']) {
    const nested = asRecord(data[key]);
    if (nested && hasApprovalEvidence(nested, explicitlyRejected)) return;
  }
  return data;
}

export function recognizeOxygenHttpRejectionCode(
  operation: OxygenProviderDiagnostic['operation'],
  diagnostic: OxygenProviderDiagnostic
): RecognizedOxygenRejectionCode | undefined {
  const statementRequired =
    operation === 'book' &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    diagnostic.providerMessage ===
      'User does not have a valid statement and user has option to add another bank';
  if (statementRequired) return oxygenStatementRequiredCode;

  if (oxygenStatementLinkSentRejection({ ...diagnostic, operation })) {
    return oxygenStatementLinkSentCode;
  }
  if (oxygenExistingBvnRejection({ ...diagnostic, operation })) {
    return oxygenExistingBvnCode;
  }

  const activeLoan =
    operation === 'book' &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    diagnostic.providerMessage === 'User has an active loan';
  if (activeLoan) return oxygenActiveLoanCode;

  const invalidOtp =
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    (operation === 'approve'
      ? isApprovalOtpMessage(diagnostic.providerMessage)
      : (operation === 'validate_existing' || operation === 'validate_new') &&
        diagnostic.providerMessage === otpValidationFailed);
  if (invalidOtp) return oxygenInvalidOtpCode;

  return undefined;
}

export async function readBoundedOxygenJsonBody(
  response: Response,
  observe: (
    capture: OxygenObservedResponse['capture'],
    body?: unknown,
    failure?: OxygenObservedResponse['failure'],
    eligibilityRawBytes?: Uint8Array
  ) => void | Promise<void>
): Promise<unknown> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!reader) {
    await observe('unavailable');
    throw new Error('Missing body');
  }
  while (true) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try {
      next = await reader.read();
    } catch (error) {
      await observe('unavailable');
      throw error;
    }
    if (next.done) break;
    size += next.value.byteLength;
    if (size > 2_097_152) {
      await reader.cancel();
      await observe('oversized');
      throw new Error('Too large');
    }
    chunks.push(next.value);
  }
  const bytes = Buffer.concat(chunks);
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    await observe('non_json', undefined, undefined, bytes);
    throw new Error('Invalid response');
  }
  await observe('parsed', raw, undefined, bytes);
  return raw;
}
