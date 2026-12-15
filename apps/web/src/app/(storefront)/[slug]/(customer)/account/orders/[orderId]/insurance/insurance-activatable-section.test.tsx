import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';
import { InsuranceActivatableSection } from './insurance-activatable-section';

vi.mock(
  '@/app/(storefront)/[slug]/(customer)/account/assurance/assurance-activation-dialog',
  () => ({
    AssuranceActivationDialog: ({
      item,
      open,
      onActivated,
      onOpenChange,
    }: {
      item: ActivatableAssuranceItemDto | null;
      open: boolean;
      onActivated: () => void;
      onOpenChange: (open: boolean) => void;
    }) =>
      open && item ? (
        <div data-testid="activation-dialog">
          <span>Dialog for {item.name}</span>
          <button type="button" onClick={onActivated}>
            Confirm Activation
          </button>
          <button type="button" onClick={() => onOpenChange(false)}>
            Dismiss Dialog
          </button>
        </div>
      ) : null,
  })
);

const sampleItems: ActivatableAssuranceItemDto[] = [
  {
    orderId: 'order-1',
    orderNumber: 'ORD-1',
    orderItemId: 'item-1',
    productId: 'prod-1',
    name: 'iPhone 15 Pro',
    price: 1500000,
    assuranceFee: 75000,
    deviceType: 'Phone',
    deviceMake: 'Apple',
    deviceModel: 'iPhone 15 Pro',
    deviceColor: 'Natural Titanium',
    imei: '356789012345678',
    serialNumber: null,
    imageUrl: null,
    deliveredAt: '2026-12-01T00:00:00Z',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  },
  {
    orderId: 'order-1',
    orderNumber: 'ORD-1',
    orderItemId: 'item-2',
    productId: 'prod-2',
    name: 'MacBook Air M3',
    price: 1800000,
    assuranceFee: 90000,
    deviceType: 'Laptop',
    deviceMake: 'Apple',
    deviceModel: 'MacBook Air M3',
    deviceColor: 'Silver',
    imei: null,
    serialNumber: 'C02XYZ123456',
    imageUrl: null,
    deliveredAt: '2026-12-01T00:00:00Z',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  },
  {
    orderId: 'order-1',
    orderNumber: 'ORD-1',
    orderItemId: 'item-3',
    productId: 'prod-3',
    name: 'iPad Pro',
    price: 900000,
    assuranceFee: 45000,
    deviceType: 'Others',
    deviceMake: 'Apple',
    deviceModel: 'iPad Pro',
    deviceColor: 'Space Black',
    imei: null,
    serialNumber: null,
    imageUrl: null,
    deliveredAt: '2026-12-01T00:00:00Z',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  },
];

describe('InsuranceActivatableSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders optional heading, formatted coverage amounts, and device identifiers', () => {
    render(
      <InsuranceActivatableSection
        heading="Remaining Items Ready to Activate"
        items={sampleItems}
        locale="en-NG"
        onActivated={vi.fn()}
      />
    );

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Remaining Items Ready to Activate',
      })
    ).toBeInTheDocument();
    expect(screen.getByText('Coverage Amount: ₦1,500,000')).toBeInTheDocument();
    expect(screen.getByText('IMEI: 356789012345678')).toBeInTheDocument();
    expect(screen.getByText('S/N: C02XYZ123456')).toBeInTheDocument();
    expect(
      screen.getByText('Complete your device KYC & photo to activate')
    ).toBeInTheDocument();
  });

  it('opens the activation dialog on click and closes plus notifies on activation', () => {
    const onActivated = vi.fn();

    render(
      <InsuranceActivatableSection
        items={[sampleItems[0]]}
        locale="en-NG"
        onActivated={onActivated}
      />
    );

    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByTestId('activation-dialog')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: /activate protection/i })
    );

    expect(screen.getByTestId('activation-dialog')).toHaveTextContent(
      'Dialog for iPhone 15 Pro'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Activation' }));

    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('activation-dialog')).toBeNull();
  });
});
