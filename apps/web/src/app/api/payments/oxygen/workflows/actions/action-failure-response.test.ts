import { oxygenProviderRejectionCode } from '@baci/shared/oxygen';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/payments/oxygen/action-error-logging', () => ({
  logOxygenActionFailure: vi.fn(),
}));

import { logOxygenActionFailure } from '@/lib/payments/oxygen/action-error-logging';
import { OxygenActionExecutionError } from '@/lib/payments/oxygen/action-execution-error';
import {
  oxygenActiveLoanCode,
  oxygenActiveLoanMessage,
  oxygenStatementRequiredCode,
  oxygenStatementRequiredMessage,
} from '@/lib/payments/oxygen/booking-rejection';
import {
  OxygenExistingBvnPreflightError,
  oxygenExistingBvnCode,
  oxygenExistingBvnMessage,
} from '@/lib/payments/oxygen/existing-bvn';
import { oxygenInvalidStatementResponseMessage } from '@/lib/payments/oxygen/invalid-statement-response';
import {
  oxygenInvalidOtpCode,
  oxygenInvalidOtpMessage,
} from '@/lib/payments/oxygen/otp-rejection';
import { OxygenProviderFailure } from '@/lib/payments/oxygen/provider';
import { oxygenDiagnostic } from '@/lib/payments/oxygen/provider-diagnostic';
import {
  oxygenStatementLinkSentCode,
  oxygenStatementLinkSentMessage,
} from '@/lib/payments/oxygen/statement-linking';
import { mapOxygenActionFailureResponse } from './action-failure-response';

const headers = { 'Cache-Control': 'no-store' };

describe('mapOxygenActionFailureResponse', () => {
  it('returns the safe invalid-code response even when Oxygen used HTTP 200 for an approval rejection', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'approve_booking',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', oxygenInvalidOtpCode, {
        ...oxygenDiagnostic('approve', 'http', 'rejected', Date.now()),
        httpStatus: 200,
        capture: 'parsed',
        providerMessage: 'Invalid OTP',
      }),
      headers,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: oxygenInvalidOtpCode,
      error: oxygenInvalidOtpMessage,
    });
  });

  it('maps existing BVN provider failures on selfie_link to 409 OXYGEN_EXISTING_BVN', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'selfie_link',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', oxygenExistingBvnCode),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: oxygenExistingBvnCode,
      error: oxygenExistingBvnMessage,
    });
    expect(logOxygenActionFailure).toHaveBeenCalledWith(
      'selfie_link',
      'wf-1',
      expect.any(OxygenProviderFailure)
    );
  });

  it('includes dispatchState when OxygenExistingBvnPreflightError stops selfie_link pre-flight', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'selfie_link',
      workflowId: 'wf-1',
      failure: new OxygenExistingBvnPreflightError(),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: oxygenExistingBvnCode,
      error: oxygenExistingBvnMessage,
      dispatchState: 'not_dispatched',
    });
  });

  it('maps statement linking and statement required rejections cleanly', async () => {
    const linkSent = mapOxygenActionFailureResponse({
      action: 'refresh_eligibility',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure(
        'rejected',
        oxygenStatementLinkSentCode
      ),
      headers,
    });
    expect(await linkSent.json()).toEqual({
      code: oxygenStatementLinkSentCode,
      error: oxygenStatementLinkSentMessage,
    });

    const statementReq = mapOxygenActionFailureResponse({
      action: 'approve_booking',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure(
        'rejected',
        oxygenStatementRequiredCode
      ),
      headers,
    });
    expect(await statementReq.json()).toEqual({
      code: oxygenStatementRequiredCode,
      error: oxygenStatementRequiredMessage,
    });

    const activeLoan = mapOxygenActionFailureResponse({
      action: 'start_application',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', oxygenActiveLoanCode),
      headers,
    });
    expect(await activeLoan.json()).toEqual({
      code: oxygenActiveLoanCode,
      error: oxygenActiveLoanMessage,
    });
  });

  it('returns safe generic 409 error for unrecognized failures', async () => {
    const response = mapOxygenActionFailureResponse({
      action: 'start_application',
      workflowId: 'wf-1',
      failure: new Error('raw postgres error'),
      headers,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error:
        'Unable to confirm this step. Refresh the saved status before continuing.',
    });
  });

  it('returns redacted 4xx provider rejection messages from wrapped execution errors and direct provider failures', async () => {
    const wrapped = mapOxygenActionFailureResponse({
      action: 'validate_nin',
      workflowId: 'wf-1',
      failure: new OxygenActionExecutionError('Action failed', {
        outcome: 'failed',
        errorKind: 'provider_rejected',
        httpStatus: 400,
        providerMessage: 'Date of birth does not match NIN record',
      }),
      headers,
    });
    expect(wrapped.status).toBe(409);
    expect(await wrapped.json()).toEqual({
      code: oxygenProviderRejectionCode,
      error: 'Date of birth does not match NIN record',
      providerMessage: 'Date of birth does not match NIN record',
    });

    const direct = mapOxygenActionFailureResponse({
      action: 'book',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', undefined, {
        operation: 'book',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 422,
        providerCode: null,
        providerMessage:
          'Loan amount exceeds allowed limit for ada@example.test',
        providerRequestId: null,
        capture: 'parsed',
        occurredAt: '2026-12-09T09:00:00Z',
        durationMs: 120,
      }),
      headers,
    });
    expect(direct.status).toBe(409);
    const directBody = await direct.json();
    expect(directBody.code).toBe(oxygenProviderRejectionCode);
    expect(directBody.providerMessage).toBe(
      'Loan amount exceeds allowed limit for [redacted]'
    );
    expect(directBody.providerMessage).not.toContain('ada@example.test');
  });

  it('never leaks 5xx indeterminate errors or boilerplate status phrases', async () => {
    const indeterminate = mapOxygenActionFailureResponse({
      action: 'book',
      workflowId: 'wf-1',
      failure: new OxygenActionExecutionError('Indeterminate', {
        outcome: 'indeterminate',
        errorKind: 'provider_indeterminate',
        httpStatus: 502,
        providerMessage: 'Upstream gateway trace secret',
      }),
      headers,
    });
    expect(await indeterminate.json()).toEqual({
      error:
        'Unable to confirm this step. Refresh the saved status before continuing.',
    });

    const boilerplate = mapOxygenActionFailureResponse({
      action: 'start_application',
      workflowId: 'wf-1',
      failure: new OxygenActionExecutionError('Action failed', {
        outcome: 'failed',
        errorKind: 'provider_rejected',
        httpStatus: 400,
        providerMessage: 'Bad Request',
      }),
      headers,
    });
    expect(await boilerplate.json()).toEqual({
      error:
        'Unable to confirm this step. Refresh the saved status before continuing.',
    });
  });

  it('maps Oxygen invalid statement response rejections to actionable customer guidance within OXYGEN_PROVIDER_REJECTION', async () => {
    const wrapped = mapOxygenActionFailureResponse({
      action: 'refresh_eligibility',
      workflowId: 'wf-1',
      failure: new OxygenActionExecutionError('Eligibility rejected', {
        outcome: 'failed',
        errorKind: 'provider_rejected',
        operation: 'eligibility',
        httpStatus: 400,
        providerMessage: 'Invalid statement response received',
      }),
      headers,
    });
    expect(wrapped.status).toBe(409);
    expect(await wrapped.json()).toEqual({
      code: oxygenProviderRejectionCode,
      error: oxygenInvalidStatementResponseMessage,
      providerMessage: oxygenInvalidStatementResponseMessage,
    });

    const direct = mapOxygenActionFailureResponse({
      action: 'refresh_eligibility',
      workflowId: 'wf-1',
      failure: new OxygenProviderFailure('rejected', undefined, {
        operation: 'eligibility',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerCode: null,
        providerMessage: 'Invalid statement response received',
        providerRequestId: null,
        capture: 'parsed',
        occurredAt: '2026-12-14T15:55:48Z',
        durationMs: 28120,
      }),
      headers,
    });
    expect(direct.status).toBe(409);
    expect(await direct.json()).toEqual({
      code: oxygenProviderRejectionCode,
      error: oxygenInvalidStatementResponseMessage,
      providerMessage: oxygenInvalidStatementResponseMessage,
    });

    const otherAction = mapOxygenActionFailureResponse({
      action: 'book',
      workflowId: 'wf-1',
      failure: new OxygenActionExecutionError('Book rejected', {
        outcome: 'failed',
        errorKind: 'provider_rejected',
        operation: 'book',
        httpStatus: 400,
        providerMessage: 'Invalid statement response received',
      }),
      headers,
    });
    expect(await otherAction.json()).toEqual({
      code: oxygenProviderRejectionCode,
      error: 'Invalid statement response received',
      providerMessage: 'Invalid statement response received',
    });
  });
});
it('exposes only a static timeout signal after eligibility retries', async () => {
  const response = mapOxygenActionFailureResponse({
    action: 'refresh_eligibility',
    workflowId: 'wf',
    headers,
    failure: new OxygenActionExecutionError('private', {
      errorKind: 'provider_indeterminate',
      operation: 'eligibility',
      outcome: 'failed',
      providerCode: 'timeout',
      providerMessage: 'private',
    }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_ELIGIBILITY_TIMEOUT',
    error: 'Oxygen is still checking your bank details. Check for an update.',
  });
});
