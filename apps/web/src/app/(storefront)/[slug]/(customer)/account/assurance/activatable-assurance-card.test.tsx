import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-types';
import { ActivatableAssuranceCard } from './activatable-assurance-card';

function buildItem(
  overrides: Partial<ActivatableAssuranceItemDto> = {}
): ActivatableAssuranceItemDto {
  return {
    orderId: 'order-12345678-abcd',
    orderNumber: 'OG-1001',
    orderItemId: 'item-1',
    productId: 'prod-1',
    name: 'iPhone 16 Pro Max',
    price: 1_200_000,
    assuranceFee: 60_000,
    deviceType: 'Phone',
    deviceMake: 'Apple',
    deviceModel: 'iPhone 16 Pro Max',
    deviceColor: 'Natural Titanium',
    imei: '351234567890123',
    serialNumber: null,
    imageUrl: null,
    deliveredAt: '2026-12-01T10:00:00Z',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    ...overrides,
  };
}

describe('ActivatableAssuranceCard', () => {
  it('renders order, coverage, IMEI, and calls onActivate with item', () => {
    const item = buildItem();
    const onActivate = vi.fn();

    render(<ActivatableAssuranceCard item={item} onActivate={onActivate} />);

    expect(screen.getByText('iPhone 16 Pro Max')).toBeTruthy();
    expect(screen.getByText(/Order #OG-1001/)).toBeTruthy();
    expect(screen.getByText(/Coverage ₦1,200,000/)).toBeTruthy();
    expect(screen.getByText('Delivered')).toBeTruthy();
    expect(screen.getByText('IMEI: 351234567890123')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: /Activate Protection/i })
    );
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith(item);
  });

  it('falls back cleanly when orderNumber, imei, and serialNumber vary', () => {
    const serialItem = buildItem({
      orderNumber: null,
      imei: null,
      serialNumber: 'SN-98765',
    });
    const { rerender } = render(
      <ActivatableAssuranceCard item={serialItem} onActivate={vi.fn()} />
    );

    expect(screen.getByText(/Order #order-12/)).toBeTruthy();
    expect(screen.getByText('S/N: SN-98765')).toBeTruthy();

    rerender(
      <ActivatableAssuranceCard
        item={buildItem({ imei: null, serialNumber: null })}
        onActivate={vi.fn()}
      />
    );
    expect(
      screen.getByText('Supply device identifier during activation')
    ).toBeTruthy();
  });
});
