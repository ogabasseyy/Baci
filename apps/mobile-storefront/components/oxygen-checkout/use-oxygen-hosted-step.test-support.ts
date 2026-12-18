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
  const selfieStatus: jest.MockedFunction<OxygenClient['selfieStatus']> = jest
    .fn()
    .mockResolvedValue({
      confirmed,
      checkedAt: '2026-11-30T12:00:00.000Z',
    });
  const execute: jest.MockedFunction<OxygenWorkflowController['execute']> = jest
    .fn()
    .mockResolvedValue(undefined);
  const refresh: jest.MockedFunction<OxygenWorkflowController['refresh']> = jest
    .fn()
    .mockResolvedValue(undefined);
  const pollHostedStatus: jest.MockedFunction<
    OxygenWorkflowController['pollHostedStatus']
  > = jest.fn().mockResolvedValue(undefined);
  const getState: jest.MockedFunction<OxygenWorkflowController['getState']> =
    jest.fn().mockReturnValue({
      busy: false,
      error: null,
      capabilities: null,
      snapshot: hostedStepSnapshot,
    });
  const client: Pick<OxygenClient, 'selfieStatus'> = { selfieStatus };
  const controller: Pick<
    OxygenWorkflowController,
    'execute' | 'refresh' | 'pollHostedStatus' | 'getState'
  > = {
    execute,
    refresh,
    pollHostedStatus,
    getState,
  };
  return {
    selfieStatus,
    execute,
    refresh,
    pollHostedStatus,
    getState,
    options: {
      snapshot: hostedStepSnapshot,
      ready: true,
      disabled: false,
      client,
      controller,
    },
  };
}
