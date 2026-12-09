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
    (operation === 'validate_existing' || operation === 'validate_new') &&
    diagnostic.httpStatus === 400 &&
    diagnostic.outcome === 'rejected' &&
    diagnostic.providerMessage === 'OTP validation failed. Please try again';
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
