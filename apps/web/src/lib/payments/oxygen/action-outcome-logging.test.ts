import { describe, expect, it, vi } from 'vitest';
import { logOxygenActionOutcome } from './action-outcome-logging';

describe('logOxygenActionOutcome', () => {
  it('logs safe non-PII state for friction-point actions and skips non-friction actions', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      logOxygenActionOutcome('start_application', 'wf-1', {
        stage: 'phone',
        state: {},
      });
      expect(infoSpy).not.toHaveBeenCalled();

      logOxygenActionOutcome('refresh_eligibility', 'wf-2', {
        stage: 'eligibility_required',
        state: {
          selfieUrl: 'https://selfie.example.test/?token=secret',
          eligibilityStatus: 'pending',
          eligibilityProgress: 'eligibility_review',
          kyc: {
            bvn_status: 'DONE',
            nin_status: 'NOT_DONE',
            phone_status: 'DONE',
            selfie_status: 'NOT_DONE',
            bank_status: 'DONE',
            address_status: 'NOT_DONE',
          },
        },
      });

      expect(infoSpy).toHaveBeenCalledWith('oxygen_workflow_action_outcome', {
        action: 'refresh_eligibility',
        workflowId: 'wf-2',
        stage: 'eligibility_required',
        hasSelfieUrl: true,
        eligibilityStatus: 'pending',
        eligibilityProgress: 'eligibility_review',
        kyc: {
          bvn: 'DONE',
          nin: 'NOT_DONE',
          phone: 'DONE',
          selfie: 'NOT_DONE',
          bank: 'DONE',
          address: 'NOT_DONE',
        },
      });
    } finally {
      infoSpy.mockRestore();
    }
  });
});
