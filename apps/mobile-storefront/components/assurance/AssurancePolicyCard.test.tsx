import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AssurancePolicyCard } from './AssurancePolicyCard';
import type { CustomerAssurancePolicy } from './assurance-api';

const basePolicy: CustomerAssurancePolicy = {
  id: 'pol-1',
  orderId: 'ord-1',
  orderNumber: 'ORD-101',
  orderItemId: 'item-1',
  policyNumber: 'TESTACC/AR/12/2026/HQ/3793',
  mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  status: 'active',
  source: 'customer_activation',
  startDate: '2026-01-01T00:00:00.000Z',
  expiryDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  premium: 25_000,
  coverage: 500_000,
  itemsInsured: { product_name: 'iPhone 16 Pro' },
  claimStatus: 'none',
  claimStage: null,
  claimProgress: null,
  claimComment: null,
  certificateUrl: null,
  provider: 'Sovereign Trust Insurance Plc',
  policyType: 'gadget',
  inspectionLink: null,
  inspectionStatus: 'completed',
  claimLink: null,
  activationFailureReason: null,
  orderDelivered: true,
};

describe('AssurancePolicyCard', () => {
  it('shows an expiring-soon warning banner when policy expires within 30 days', () => {
    render(
      <AssurancePolicyCard
        policy={basePolicy}
        onOpenInspection={jest.fn()}
        onOpenClaim={jest.fn()}
        onOpenCertificate={jest.fn()}
      />
    );

    expect(screen.getByText(/Protection expiring in \d+ days?/i)).toBeTruthy();
  });

  it('exposes Check Status for processing customer activations and calls onCheckStatus', () => {
    const onCheckStatus = jest.fn();
    render(
      <AssurancePolicyCard
        policy={{
          ...basePolicy,
          status: 'processing',
          policyNumber: null,
          expiryDate: null,
          inspectionStatus: 'pending',
        }}
        onOpenInspection={jest.fn()}
        onOpenClaim={jest.fn()}
        onOpenCertificate={jest.fn()}
        onCheckStatus={onCheckStatus}
      />
    );

    const btn = screen.getByText('Check Status');
    fireEvent.press(btn);
    expect(onCheckStatus).toHaveBeenCalledTimes(1);
  });
});
