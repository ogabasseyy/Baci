import { describe, expect, it } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { canChooseAnotherOxygenPaymentMethod } from './can-choose-another-payment-method';

function makeSnapshot(
  overrides: Partial<OxygenRuntimeSnapshot> = {}
): OxygenRuntimeSnapshot {
  return {
    workflowId: 'wf-1',
    version: 1,
    stage: 'eligibility_required',
    executionEnabled: true,
    pending: null,
    state: {},
    ...overrides,
  } as OxygenRuntimeSnapshot;
}

describe('canChooseAnotherOxygenPaymentMethod', () => {
  it.each([
    'application_required',
    'eligibility_required',
    'kyc_required',
    'plan_required',
  ] as const)('allows exit in pre-booking idle stage %s', (stage) => {
    expect(canChooseAnotherOxygenPaymentMethod(makeSnapshot({ stage }))).toBe(
      true
    );
  });

  it('blocks exit when snapshot is missing, pending, booked, or post-booking', () => {
    expect(canChooseAnotherOxygenPaymentMethod(null)).toBe(false);
    expect(canChooseAnotherOxygenPaymentMethod(undefined)).toBe(false);
    expect(
      canChooseAnotherOxygenPaymentMethod(
        makeSnapshot({ pending: { action: 'selfie_link' } as never })
      )
    ).toBe(false);
    expect(
      canChooseAnotherOxygenPaymentMethod(
        makeSnapshot({ state: { bookingReference: 'BK-1' } as never })
      )
    ).toBe(false);
    expect(
      canChooseAnotherOxygenPaymentMethod(makeSnapshot({ stage: 'booked' }))
    ).toBe(false);
    expect(
      canChooseAnotherOxygenPaymentMethod(
        makeSnapshot({ stage: 'payment_required' })
      )
    ).toBe(false);
  });
});
