import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  type DashboardOrderPolicySummary,
  OrderAssuranceCard,
} from './order-assurance-card';

const basePolicy: DashboardOrderPolicySummary = {
  id: 'policy-1',
  mycover_policy_number: 'MCA-12345',
  status: 'active',
  source: 'customer_activation',
  provider_name: null,
  coverage_amount: 500000,
  premium_amount: 25000,
  inspection_status: 'completed',
  claim_status: 'submitted',
};

describe('OrderAssuranceCard', () => {
  it('returns null when there are no assured items and no policies', () => {
    const { container } = render(
      <OrderAssuranceCard hasAssuranceItems={false} policies={[]} />
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders customer-initiated activation message when assured items exist without policies', () => {
    render(<OrderAssuranceCard hasAssuranceItems={true} policies={[]} />);

    expect(screen.getByText('Ogabassey Assurance')).toBeTruthy();
    expect(screen.getByText(/Customer-initiated activation/)).toBeTruthy();
    expect(screen.getByText('Activate Protection')).toBeTruthy();
  });

  it('renders policy number, status, provider fallback, inspection status, and claim status', () => {
    render(
      <OrderAssuranceCard hasAssuranceItems={true} policies={[basePolicy]} />
    );

    expect(screen.getByText('MCA-12345')).toBeTruthy();
    expect(screen.getByText('active')).toBeTruthy();
    expect(screen.getByText(/Sovereign Trust Insurance Plc/)).toBeTruthy();
    expect(screen.getByText(/Inspection: completed/)).toBeTruthy();
    expect(screen.getByText(/Claim: submitted/)).toBeTruthy();
  });
});
