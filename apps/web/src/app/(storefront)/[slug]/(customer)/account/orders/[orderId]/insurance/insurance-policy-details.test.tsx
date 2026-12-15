import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InsurancePolicyDetails } from './insurance-policy-details';
import type { Policy } from './insurance-policy-types';

const basePolicy: Policy = {
  certificateUrl: 'https://cdn.example.test/policy.pdf',
  claimComment: null,
  claimLink: null,
  claimProgress: null,
  claimStage: null,
  claimStatus: 'None',
  coverage: 250000,
  customer_email: 'customer@example.test',
  expiryDate: '2027-06-25T00:00:00.000Z',
  id: 'policy-1',
  inspectionLink: null,
  inspectionStatus: 'completed',
  itemsInsured: {
    imei: '123456789012345',
    product_id: 'product-1',
    product_name: 'iPhone 15',
  },
  orderDelivered: true,
  policyNumber: 'MC-2048',
  premium: 12500,
  provider: 'Sovereign Trust',
  startDate: '2026-06-25T00:00:00.000Z',
  status: 'active',
};

describe('InsurancePolicyDetails', () => {
  it('renders formatted dates, amounts, and insured device identifier', () => {
    render(<InsurancePolicyDetails policy={basePolicy} locale="en-NG" />);

    expect(screen.getByText('25/06/2026')).toBeInTheDocument();
    expect(screen.getByText('25/06/2027')).toBeInTheDocument();
    expect(screen.getByText('₦250,000')).toBeInTheDocument();
    expect(screen.getByText('₦12,500')).toBeInTheDocument();
    expect(screen.getByText('iPhone 15')).toBeInTheDocument();
    expect(screen.getByText('IMEI: 123456789012345')).toBeInTheDocument();
    expect(screen.queryByText('Claim Status')).toBeNull();
  });

  it('renders claim status details and serial number fallback when present', () => {
    render(
      <InsurancePolicyDetails
        locale="en-NG"
        policy={{
          ...basePolicy,
          claimComment: 'Technician reviewing photo evidence.',
          claimProgress: 'Awaiting repair quote',
          claimStatus: 'offer_sent',
          itemsInsured: {
            product_name: 'MacBook Air',
            serial_number: 'C02XYZ123',
          },
          startDate: 'invalid-date',
        }}
      />
    );

    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('S/N: C02XYZ123')).toBeInTheDocument();
    expect(screen.getByText('offer sent')).toBeInTheDocument();
    expect(
      screen.getByText('Technician reviewing photo evidence.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Progress: Awaiting repair quote')
    ).toBeInTheDocument();
  });
});
