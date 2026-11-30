import { oxygenRuntimeSnapshotSchema } from '@baci/shared/oxygen';
import type { OxygenClient } from '@/services/oxygen/client';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';

export const hostedStepSnapshot = oxygenRuntimeSnapshotSchema.parse({
  workflowId: '11111111-1111-4111-8111-111111111111',
  stage: 'kyc_required',
  version: 2,
  environment: 'staging',
  executionEnabled: true,
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
  state: {
    validated: true,
    applicationReference: '22222222-2222-4222-8222-222222222222',
    selfieUrl: 'https://selfie.example/verify',
  },
});

export function setupHostedStep(confirmed: boolean) {
  const selfieStatus = jest.fn().mockResolvedValue({ confirmed });
  const execute = jest.fn().mockResolvedValue(undefined);
  const refresh = jest.fn().mockResolvedValue(undefined);
  const pollHostedStatus = jest.fn().mockResolvedValue(undefined);
  return {
    selfieStatus,
    execute,
    refresh,
    pollHostedStatus,
    options: {
      snapshot: hostedStepSnapshot,
      ready: true,
      disabled: false,
      client: { selfieStatus } as unknown as OxygenClient,
      controller: {
        execute,
        refresh,
        pollHostedStatus,
      } as unknown as OxygenWorkflowController,
    },
  };
}
