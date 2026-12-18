import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
} from '@/lib/insurance/customer-insurance-data';
import {
  ActivatableAssuranceCard,
  AssuranceHistoricalPolicyCard,
  AssurancePolicyCard,
  getDeviceIdentifier,
  getDeviceTitle,
} from './assurance-policy-card';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const basePolicy: CustomerInsurancePolicyDto = {
  id: 'pol-1',
  orderId: 'order-1',
  orderItemId: 'order-item-1',
  orderNumber: 'ORD-100',
  orderDelivered: true,
  policyType: 'gadget',
  mycoverProductId: 'prod-1',
  policyNumber: 'MC-2048',
  provider: 'Sovereign Trust',
  status: 'active',
  source: 'checkout',
  coverage: 500_000,
  premium: 25_000,
  startDate: '2026-01-01T00:00:00.000Z',
  expiryDate: new Date(Date.now() + 10 * 86_400_000).toISOString(),
  certificateUrl: 'https://mycover.ai/cert.pdf',
  claimStatus: 'None',
  claimStage: null,
  claimProgress: null,
  claimComment: null,
  claimLink: 'https://mycover.ai/purchase?q=claim',
  inspectionStatus: 'completed',
  inspectionLink: null,
  activationFailureReason: null,
  itemsInsured: {
    product_name: 'iPhone 16 Pro',
    imei: '123456789012345',
  },
};

describe('assurance-policy-card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'open').mockImplementation(() => null);
  });

  it('extracts device title and identifier from object or array formats', () => {
    expect(getDeviceTitle(basePolicy)).toBe('iPhone 16 Pro');
    expect(
      getDeviceTitle({
        ...basePolicy,
        itemsInsured: [{ description: 'MacBook Air' }],
      })
    ).toBe('MacBook Air');
    expect(getDeviceTitle({ ...basePolicy, itemsInsured: null })).toBe(
      'Insured Device'
    );

    expect(getDeviceIdentifier(basePolicy)).toBe('IMEI: 123456789012345');
    expect(
      getDeviceIdentifier({
        ...basePolicy,
        itemsInsured: { serial_number: 'SN-999' },
      })
    ).toBe('S/N: SN-999');
  });

  it('renders claim button, expiry warning, certificate link, and order details link for active expiring policy', () => {
    const onOpenClaim = vi.fn();

    render(
      <AssurancePolicyCard
        policy={basePolicy}
        getHref={(path) => `/ogabassey${path}`}
        onOpenClaim={onOpenClaim}
      />
    );

    expect(screen.getByText('iPhone 16 Pro')).toBeInTheDocument();
    expect(screen.getByText(/Protection Expiring Soon:/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /certificate/i })).toHaveAttribute(
      'href',
      'https://mycover.ai/cert.pdf'
    );
    expect(
      screen.getByRole('link', { name: /view policy details/i })
    ).toHaveAttribute(
      'href',
      '/ogabassey/account/orders/order-1/insurance?policyId=pol-1'
    );

    fireEvent.click(
      screen.getByRole('button', { name: /report damage \/ file a claim/i })
    );
    expect(onOpenClaim).toHaveBeenCalledWith(basePolicy);
  });

  it('renders pre-loss inspection button when inspection is pending with a hosted URL', () => {
    render(
      <AssurancePolicyCard
        policy={{
          ...basePolicy,
          inspectionStatus: 'pending',
          inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        }}
        getHref={(p) => p}
        onOpenClaim={vi.fn()}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: /complete pre-loss inspection/i })
    );
    expect(window.open).toHaveBeenCalledWith(
      'https://mycover.ai/purchase?q=inspect',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('renders historical and activatable assurance cards', () => {
    const onActivate = vi.fn();
    const item: ActivatableAssuranceItemDto = {
      orderId: 'order-2',
      orderNumber: 'ORD-200',
      orderItemId: 'item-2',
      productId: 'prod-item-2',
      name: 'Samsung S25',
      price: 900_000,
      assuranceFee: 45_000,
      imei: '999999999999999',
      serialNumber: null,
      deviceType: 'Phone',
      deviceMake: 'Samsung',
      deviceModel: 'Galaxy S25',
      deviceColor: 'Black',
      imageUrl: null,
      deliveredAt: '2026-06-01T00:00:00.000Z',
      mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    };

    render(
      <>
        <AssuranceHistoricalPolicyCard
          policy={{ ...basePolicy, status: 'expired' }}
        />
        <ActivatableAssuranceCard item={item} onActivate={onActivate} />
      </>
    );

    expect(screen.getByText('Expired')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /activate protection/i })
    );
    expect(onActivate).toHaveBeenCalledWith(item);
  });
});
