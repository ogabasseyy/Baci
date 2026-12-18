import { describe, expect, it } from 'vitest';
import {
  oxygenExistingBvnCode,
  oxygenRuntimeSnapshotSchema,
  oxygenSelfieBlockHeader,
} from './index';

const snapshot = {
  workflowId: '11111111-1111-4111-8111-111111111111',
  stage: 'kyc_required',
  version: 2,
  environment: 'staging',
  executionEnabled: true,
  state: {
    validated: true,
    kyc: {
      phone_status: 'DONE',
      bvn_status: 'DONE',
      selfie_status: 'NOT_DONE',
      nin_status: 'NOT_DONE',
      bank_status: 'NOT_DONE',
      address_status: 'NOT_DONE',
    },
  },
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
} as const;

describe('Oxygen existing-BVN shared contract', () => {
  it('exports the shared error code and capability header', () => {
    expect(oxygenExistingBvnCode).toBe('OXYGEN_EXISTING_BVN');
    expect(oxygenSelfieBlockHeader).toBe('x-oxygen-selfie-block');
  });

  it('accepts only the safe selfieBlock enum and preserves strict schema rejection', () => {
    expect(
      oxygenRuntimeSnapshotSchema.safeParse({
        ...snapshot,
        selfieBlock: 'existing_bvn',
      }).success
    ).toBe(true);
    expect(
      oxygenRuntimeSnapshotSchema.safeParse({
        ...snapshot,
        selfieBlock: null,
      }).success
    ).toBe(true);
    expect(
      oxygenRuntimeSnapshotSchema.safeParse({
        ...snapshot,
        selfieBlock: 'BVN already exists',
      }).success
    ).toBe(false);
  });
});
