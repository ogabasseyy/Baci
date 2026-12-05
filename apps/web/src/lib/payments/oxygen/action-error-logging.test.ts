import { describe, expect, it, vi } from 'vitest';
import { logOxygenActionFailure } from './action-error-logging';
import { OxygenActionExecutionError } from './action-execution-error';
import { OxygenActionPreflightError } from './action-preflight-error';
import { OxygenPaymentOriginUnverifiedError } from './payment-origin-error';
import { OxygenProviderFailure } from './provider';

describe('oxygen action error logging', () => {
  it('logs preflight, payment-origin, execution, and provider rejections safely', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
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
        'wf-2',
        new OxygenPaymentOriginUnverifiedError()
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'oxygen_workflow_action_failed',
        {
          action: 'refresh_eligibility',
          workflowId: 'wf-2',
          errorKind: 'payment_origin_unverified',
          code: 'OXYGEN_PAYMENT_ORIGIN_UNVERIFIED',
        }
      );

      logOxygenActionFailure(
        'selfie_link',
        'wf-3',
        new OxygenActionExecutionError('Hosted link rejected', {
          outcome: 'failed',
          errorKind: 'untrusted_hosted_link',
          operation: 'selfie',
          httpStatus: 200,
        })
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'oxygen_workflow_action_failed',
        {
          action: 'selfie_link',
          workflowId: 'wf-3',
          errorKind: 'untrusted_hosted_link',
          outcome: 'failed',
          operation: 'selfie',
          httpStatus: 200,
        }
      );

      logOxygenActionFailure(
        'validate_customer',
        'wf-4',
        new OxygenProviderFailure('rejected', 'OXYGEN_OTP_INVALID')
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'oxygen_workflow_action_failed',
        {
          action: 'validate_customer',
          workflowId: 'wf-4',
          errorKind: 'provider_rejected',
          code: 'OXYGEN_OTP_INVALID',
        }
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});
