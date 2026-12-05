import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyOxygenExecutionError,
  logOxygenActionFailure,
  OxygenActionExecutionError,
} from './action-error-logging';
import { OxygenActionPreflightError } from './action-preflight-error';
import { OxygenPaymentOriginUnverifiedError } from './payment-origin-error';
import { OxygenProviderFailure } from './provider';

describe('oxygen action error logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies untrusted hosted link and provider failures safely', () => {
    expect(
      classifyOxygenExecutionError(new Error('Untrusted hosted link'), false, {
        operation: 'selfie',
        httpStatus: 200,
      })
    ).toEqual({
      outcome: 'failed',
      errorKind: 'untrusted_hosted_link',
      operation: 'selfie',
      httpStatus: 200,
    });

    expect(
      classifyOxygenExecutionError(
        new OxygenProviderFailure('rejected', undefined),
        false,
        { operation: 'selfie', httpStatus: 400 }
      )
    ).toEqual({
      outcome: 'failed',
      errorKind: 'provider_rejected',
      operation: 'selfie',
      httpStatus: 400,
    });
  });

  it('logs preflight, payment-origin, execution, and provider rejections safely', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logOxygenActionFailure(
      'selfie_link',
      'wf-1',
      new OxygenActionPreflightError('Not allowed')
    );
    expect(errorSpy).toHaveBeenLastCalledWith(
      'oxygen_workflow_action_preflight_rejected',
      {
        action: 'selfie_link',
        workflowId: 'wf-1',
        code: 'OXYGEN_ACTION_NOT_DISPATCHED',
      }
    );

    logOxygenActionFailure(
      'refresh_eligibility',
      'wf-1',
      new OxygenPaymentOriginUnverifiedError()
    );
    expect(errorSpy).toHaveBeenLastCalledWith('oxygen_workflow_action_failed', {
      action: 'refresh_eligibility',
      workflowId: 'wf-1',
      errorKind: 'payment_origin_unverified',
      code: 'OXYGEN_PAYMENT_ORIGIN_UNVERIFIED',
    });

    logOxygenActionFailure(
      'selfie_link',
      'wf-1',
      new OxygenActionExecutionError('Action failed', {
        outcome: 'failed',
        errorKind: 'provider_rejected',
        operation: 'selfie',
        httpStatus: 422,
      })
    );
    expect(errorSpy).toHaveBeenLastCalledWith('oxygen_workflow_action_failed', {
      action: 'selfie_link',
      workflowId: 'wf-1',
      errorKind: 'provider_rejected',
      outcome: 'failed',
      operation: 'selfie',
      httpStatus: 422,
    });
  });
});
