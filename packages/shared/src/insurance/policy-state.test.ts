import { describe, expect, it } from 'vitest';
import {
  getInsurancePolicyStateLabel,
  isInsurancePolicyClaimable,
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

  it('marks active policies with past expiry dates as expired', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        policyExpiryDate: '2026-12-01T00:00:00.000Z',
        inspectionStatus: 'completed',
        orderDelivered: true,
        now,
      }).state
    ).toBe('expired');
  });

  it('gates claimability to active, unexpired, post-inspection policies', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'completed',
        orderDelivered: true,
        now,
      })
    ).toBe(true);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'submitted',
        orderDelivered: true,
        now,
      })
    ).toBe(true);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2026-12-01T00:00:00.000Z',
        inspectionStatus: 'completed',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2026-12-01T00:00:00.000Z',
        claimStatus: 'submitted',
        orderDelivered: true,
        now,
      })
    ).toBe(true);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'expired',
        policyExpiryDate: '2026-12-01T00:00:00.000Z',
        claimStatus: 'under_review',
        orderDelivered: true,
        now,
      })
    ).toBe(true);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'pending',
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    for (const status of ['processing', 'pending', 'expired', 'failed']) {
      expect(
        isInsurancePolicyClaimable({
          policyStatus: status,
          policyExpiryDate: '2027-06-01T00:00:00.000Z',
          inspectionStatus: 'completed',
          orderDelivered: true,
          now,
        })
      ).toBe(false);
    }

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'paid',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'claimed',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'Approved',
        orderDelivered: true,
        now,
      })
    ).toBe(true);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'claimed',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'None',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'claimed',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'Paid',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'cancelled',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        claimStatus: 'Approved',
        orderDelivered: true,
        now,
      })
    ).toBe(false);
  });

  it('keeps failed pre-loss inspections blocked even without a stored inspection link', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: null,
        orderDelivered: true,
        now,
      }).state
    ).toBe('activation_pending');
    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: null,
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
        now,
      }).state
    ).toBe('activation_pending');
    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
        now,
      })
    ).toBe(false);

    expect(
      resolveInsurancePolicyState({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: 'https://mycover.ai/purchase?q=retake',
        orderDelivered: true,
        now,
      }).state
    ).toBe('inspection_required');
    expect(
      isInsurancePolicyClaimable({
        policyStatus: 'active',
        policyExpiryDate: '2027-06-01T00:00:00.000Z',
        inspectionStatus: 'failed',
        inspectionLink: 'https://mycover.ai/purchase?q=retake',
        orderDelivered: true,
        now,
      })
    ).toBe(false);
  });
});
