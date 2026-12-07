import { describe, expect, it } from 'vitest';
import {
  getInsurancePolicyStateLabel,
  resolveInsurancePolicyState,
} from './policy-state';

describe('resolveInsurancePolicyState', () => {
  it('handles Option B pre-activation states before and after delivery', () => {
    expect(
      resolveInsurancePolicyState({
        hasPolicy: false,
        orderDelivered: false,
      }).state
    ).toBe('awaiting_delivery');

    expect(
      resolveInsurancePolicyState({
        hasPolicy: false,
        orderDelivered: true,
      }).state
    ).toBe('ready_to_activate');
  });

  it('tracks processing, failed, and pre-loss inspection states', () => {
    expect(
      resolveInsurancePolicyState({
        policyStatus: 'processing',
        orderDelivered: true,
      }).state
    ).toBe('activating');

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'failed',
        orderDelivered: true,
      }).state
    ).toBe('activation_failed');

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        inspectionStatus: 'pending',
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        orderDelivered: true,
      }).state
    ).toBe('inspection_required');
  });

  it('transitions to active_claimable, claim_in_progress, and claim_closed', () => {
    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        inspectionStatus: 'completed',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      }).state
    ).toBe('active_claimable');

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        claimStatus: 'submitted',
        claimProgress: 'Under review',
        orderDelivered: true,
      }).state
    ).toBe('claim_in_progress');

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        claimStatus: 'paid',
        orderDelivered: true,
      }).state
    ).toBe('claim_closed');

    expect(getInsurancePolicyStateLabel('active_claimable')).toBe('Protected');
    expect(getInsurancePolicyStateLabel('activation_failed')).toBe(
      'Activation Failed'
    );
    expect(getInsurancePolicyStateLabel('inspection_required')).toBe(
      'Inspection Required'
    );
  });
});
