import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CustomerInsurancePolicyDto } from '@/lib/insurance/customer-insurance-data';
import {
  AssuranceHistoricalPolicyCard,
  AssurancePolicyCard,
} from './assurance-policy-card';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

function buildPolicy(
  overrides: Partial<CustomerInsurancePolicyDto> = {}
): CustomerInsurancePolicyDto {
  return {
    id: 'pol-1',
    orderId: 'order-1',
    orderItemId: 'item-1',
    orderNumber: 'OG-1001',
    policyType: 'gadget',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    mycoverPolicyId: 'mc-pol-1',
    claimId: null,
    policyNumber: 'MCA-POL-1',
    provider: 'Sovereign Trust Insurance Plc',
    status: 'active',
    source: 'customer_activation',
    startDate: '2026-01-01T00:00:00Z',
    expiryDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    coverage: 1_200_000,
    premium: 60_000,
    customerEmail: 'ada@example.com',
    customerName: 'Ada Lovelace',
    customerPhone: '08012345678',
    certificateUrl: null,
    inspectionStatus: 'completed',
    inspectionLink: null,
    claimStatus: '',
    claimStage: null,
    claimProgress: null,
    claimComment: null,
    claimLink: null,
    activationFailureReason: null,
    orderDelivered: true,
    itemsInsured: {
      device_model: 'iPhone 16 Pro',
      device_make: 'Apple',
      imei: '356938035643809',
    },
    ...overrides,
  };
}

describe('AssurancePolicyCard', () => {
  it('shows Renew Policy on active expiring policies within 30 days and invokes onRenewPolicy', () => {
    const onRenewPolicy = vi.fn();
    const policy = buildPolicy({
      expiryDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    });

    render(
      <AssurancePolicyCard
        policy={policy}
        getHref={(path) => `/ogabassey${path}`}
        onOpenClaim={vi.fn()}
        onRenewPolicy={onRenewPolicy}
      />
    );

    const renewButton = screen.getByRole('button', { name: 'Renew Policy' });
    fireEvent.click(renewButton);
    expect(onRenewPolicy).toHaveBeenCalledWith(policy);
  });

  it('shows Renew Policy on expired historical policies and invokes onRenewPolicy', () => {
    const onRenewPolicy = vi.fn();
    const policy = buildPolicy({
      status: 'expired',
      expiryDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });

    render(
      <AssuranceHistoricalPolicyCard
        policy={policy}
        onRenewPolicy={onRenewPolicy}
      />
    );

    const renewButton = screen.getByRole('button', { name: 'Renew Policy' });
    fireEvent.click(renewButton);
    expect(onRenewPolicy).toHaveBeenCalledWith(policy);
  });

  it('hides Renew Policy when active expiry is more than 30 days away', () => {
    const policy = buildPolicy({
      expiryDate: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
    });

    render(
      <AssurancePolicyCard
        policy={policy}
        getHref={(path) => `/ogabassey${path}`}
        onOpenClaim={vi.fn()}
        onRenewPolicy={vi.fn()}
      />
    );

    expect(
      screen.queryByRole('button', { name: 'Renew Policy' })
    ).not.toBeInTheDocument();
  });
});
