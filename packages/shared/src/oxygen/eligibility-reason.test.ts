import { expect, it } from 'vitest';
import { oxygenRuntimeSnapshotSchema } from './runtime-view';

const snapshot = {
  workflowId: '11111111-1111-4111-8111-111111111111',
  stage: 'eligibility_required',
  version: 1,
  environment: 'staging',
  executionEnabled: true,
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};

it('accepts only a known financial-details reason for a failed undecided check', () => {
  const state = {
    eligibilityStatus: 'failed',
    eligibilityFailureReason: 'financial_details_mismatch',
  };
  expect(
    oxygenRuntimeSnapshotSchema.safeParse({ ...snapshot, state }).success
  ).toBe(true);
  for (const invalid of [
    { ...state, eligibilityStatus: 'pending' },
    { ...state, eligible: true },
    { ...state, eligibilityFailureReason: 'raw-provider-message' },
  ]) {
    expect(
      oxygenRuntimeSnapshotSchema.safeParse({ ...snapshot, state: invalid })
        .success
    ).toBe(false);
  }
});

it('accepts bounded non-control failure explanations and optional phone handoff flag', () => {
  expect(
    oxygenRuntimeSnapshotSchema.safeParse({
      ...snapshot,
      phoneHandoffAvailable: false,
      state: {
        eligibilityStatus: 'failed',
        eligibilityFailureExplanation:
          'Insufficient bank statement period (minimum 3 months required).',
      },
    }).success
  ).toBe(true);

  for (const invalidExplanation of [
    '',
    'a'.repeat(301),
    'Line\nbreak',
    'Bad\x00char',
  ]) {
    expect(
      oxygenRuntimeSnapshotSchema.safeParse({
        ...snapshot,
        state: {
          eligibilityStatus: 'failed',
          eligibilityFailureExplanation: invalidExplanation,
        },
      }).success
    ).toBe(false);
  }

  expect(
    oxygenRuntimeSnapshotSchema.safeParse({
      ...snapshot,
      state: {
        eligibilityStatus: 'pending',
        eligibilityFailureExplanation: 'Insufficient statement period',
      },
    }).success
  ).toBe(false);
});
