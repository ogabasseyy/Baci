import { oxygenProviderRejectionCode } from '@baci/shared/oxygen';
import { NextResponse } from 'next/server';
import { logOxygenActionFailure } from '@/lib/payments/oxygen/action-error-logging';
import { OxygenActionExecutionError } from '@/lib/payments/oxygen/action-execution-error';
import { OxygenActionPreflightError } from '@/lib/payments/oxygen/action-preflight-error';
import {
  OxygenActiveLoanPreflightError,
  oxygenActiveLoanCode,
  oxygenActiveLoanMessage,
  oxygenStatementRequiredCode,
  oxygenStatementRequiredMessage,
} from '@/lib/payments/oxygen/booking-rejection';
import { sanitizeOxygenCustomerExplanation } from '@/lib/payments/oxygen/customer-explanation';
import {
  OxygenExistingBvnPreflightError,
  oxygenExistingBvnCode,
  oxygenExistingBvnMessage,
} from '@/lib/payments/oxygen/existing-bvn';
import {
  oxygenInvalidStatementResponseMessage,
  oxygenInvalidStatementResponseRejection,
} from '@/lib/payments/oxygen/invalid-statement-response';
import {
  oxygenInvalidOtpCode,
  oxygenInvalidOtpMessage,
} from '@/lib/payments/oxygen/otp-rejection';
import {
  OxygenPaymentOriginUnverifiedError,
  oxygenPaymentOriginCode,
  oxygenPaymentOriginMessage,
} from '@/lib/payments/oxygen/payment-origin-error';
import { OxygenProviderFailure } from '@/lib/payments/oxygen/provider';
import {
  oxygenStatementLinkSentCode,
  oxygenStatementLinkSentMessage,
} from '@/lib/payments/oxygen/statement-linking';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';

export function mapOxygenActionFailureResponse({
  action,
  workflowId,
  failure,
  headers,
}: {
  action: OxygenRuntimeAction['action'];
  workflowId: string;
  failure: unknown;
  headers: HeadersInit;
}): NextResponse {
  logOxygenActionFailure(action, workflowId, failure);

  if (
    failure instanceof OxygenActiveLoanPreflightError ||
    failure instanceof OxygenActionPreflightError
  ) {
    return NextResponse.json(
      {
        code: failure.code,
        error: failure.message,
        dispatchState: 'not_dispatched',
      },
      { status: 409, headers }
    );
  }

  if (failure instanceof OxygenPaymentOriginUnverifiedError) {
    return NextResponse.json(
      { code: oxygenPaymentOriginCode, error: oxygenPaymentOriginMessage },
      { status: 409, headers }
    );
  }

  if (
    (action === 'validate_customer' || action === 'approve_booking') &&
    failure instanceof OxygenProviderFailure &&
    failure.outcome === 'rejected' &&
    failure.code === oxygenInvalidOtpCode
  ) {
    return NextResponse.json(
      { error: oxygenInvalidOtpMessage, code: oxygenInvalidOtpCode },
      { status: 409, headers }
    );
  }

  if (
    action === 'refresh_eligibility' &&
    failure instanceof OxygenProviderFailure &&
    failure.outcome === 'rejected' &&
    failure.code === oxygenStatementLinkSentCode
  ) {
    return NextResponse.json(
      {
        error: oxygenStatementLinkSentMessage,
        code: oxygenStatementLinkSentCode,
      },
      { status: 409, headers }
    );
  }

  if (
    failure instanceof OxygenProviderFailure &&
    failure.code === oxygenStatementRequiredCode
  ) {
    return NextResponse.json(
      {
        error: oxygenStatementRequiredMessage,
        code: oxygenStatementRequiredCode,
      },
      { status: 409, headers }
    );
  }

  if (
    action === 'selfie_link' &&
    (failure instanceof OxygenExistingBvnPreflightError ||
      (failure instanceof OxygenProviderFailure &&
        failure.outcome === 'rejected' &&
        failure.code === oxygenExistingBvnCode))
  ) {
    return NextResponse.json(
      {
        error: oxygenExistingBvnMessage,
        code: oxygenExistingBvnCode,
        ...(failure instanceof OxygenExistingBvnPreflightError
          ? { dispatchState: failure.dispatchState }
          : {}),
      },
      { status: 409, headers }
    );
  }

  if (
    failure instanceof OxygenProviderFailure &&
    failure.outcome === 'rejected' &&
    failure.code === oxygenActiveLoanCode
  ) {
    return NextResponse.json(
      { error: oxygenActiveLoanMessage, code: oxygenActiveLoanCode },
      { status: 409, headers }
    );
  }

  const invalidStatementResponse =
    action === 'refresh_eligibility' &&
    ((failure instanceof OxygenActionExecutionError &&
      failure.metadata.errorKind === 'provider_rejected' &&
      (failure.metadata.operation === undefined ||
        failure.metadata.operation === 'eligibility') &&
      oxygenInvalidStatementResponseRejection({
        operation: 'eligibility',
        httpStatus: failure.metadata.httpStatus ?? null,
        outcome: 'rejected',
        providerMessage: failure.metadata.providerMessage ?? null,
      })) ||
      (failure instanceof OxygenProviderFailure &&
        failure.outcome === 'rejected' &&
        failure.diagnostic !== undefined &&
        oxygenInvalidStatementResponseRejection(failure.diagnostic)));

  if (invalidStatementResponse) {
    return NextResponse.json(
      {
        error: oxygenInvalidStatementResponseMessage,
        providerMessage: oxygenInvalidStatementResponseMessage,
        code: oxygenProviderRejectionCode,
      },
      { status: 409, headers }
    );
  }

  const rejectedProviderMessage =
    failure instanceof OxygenActionExecutionError &&
    failure.metadata.errorKind === 'provider_rejected' &&
    failure.metadata.httpStatus !== undefined &&
    failure.metadata.httpStatus >= 400 &&
    failure.metadata.httpStatus < 500
      ? sanitizeOxygenCustomerExplanation(failure.metadata.providerMessage)
      : failure instanceof OxygenProviderFailure &&
          failure.outcome === 'rejected' &&
          failure.diagnostic?.httpStatus !== null &&
          failure.diagnostic?.httpStatus !== undefined &&
          failure.diagnostic.httpStatus >= 400 &&
          failure.diagnostic.httpStatus < 500
        ? sanitizeOxygenCustomerExplanation(failure.diagnostic.providerMessage)
        : undefined;

  if (rejectedProviderMessage) {
    return NextResponse.json(
      {
        error: rejectedProviderMessage,
        providerMessage: rejectedProviderMessage,
        code: oxygenProviderRejectionCode,
      },
      { status: 409, headers }
    );
  }

  if (
    action === 'refresh_eligibility' &&
    failure instanceof OxygenActionExecutionError &&
    failure.metadata.errorKind === 'provider_indeterminate' &&
    failure.metadata.providerCode === 'timeout'
  ) {
    return NextResponse.json(
      {
        code: 'OXYGEN_ELIGIBILITY_TIMEOUT',
        error:
          'Oxygen is still checking your bank details. Check for an update.',
      },
      { status: 409, headers }
    );
  }
  // Do not echo provider payloads, tokens, documents, OTPs or private DB errors.
  return NextResponse.json(
    {
      error:
        'Unable to confirm this step. Refresh the saved status before continuing.',
    },
    { status: 409, headers }
  );
}
