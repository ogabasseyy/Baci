import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OgabasseyV2PurchaseHistory } from './purchase-history';

const mockFormatCurrency = vi.hoisted(() =>
  vi.fn((amount: number) => `USD ${amount}`)
);

vi.mock('@/hooks/use-currency', () => ({
  useCurrency: () => ({
    formatCurrency: mockFormatCurrency,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    'aria-label': label,
  }: {
    href: string;
    children: ReactNode;
    'aria-label'?: string;
  }) => (
    <a href={href} aria-label={label}>
      {children}
    </a>
  ),
}));

describe('OgabasseyV2PurchaseHistory', () => {
  beforeEach(() => {
    mockFormatCurrency.mockClear();
  });

  it('groups items by order and links to details, products, and insurance', () => {
    render(
      <OgabasseyV2PurchaseHistory
        basePath="/ogabassey"
        orders={[
          {
            id: 'order-1',
            order_number: 'OGA-1042',
            created_at: '2026-07-01T00:00:00.000Z',
            total: 10000,
            items: [
              {
                id: 'item-1',
                product_slug: 'iphone-16-pro',
                category_slug: 'smartphones',
                name: 'iPhone 16 Pro',
                quantity: 1,
                price: 4500,
                has_assurance: true,
              },
              { id: 'item-2', name: 'iPad Air', quantity: 1, price: 5500 },
            ],
          },
        ]}
      />
    );

    expect(
      screen.getByRole('link', { name: /view order details/i })
    ).toHaveAttribute('href', '/ogabassey/account/orders/order-1');
    expect(
      screen.getByRole('link', { name: 'Buy iPhone 16 Pro again' })
    ).toHaveAttribute('href', '/ogabassey/smartphones/iphone-16-pro');
    expect(
      screen.getByRole('link', { name: 'Buy iPad Air again' })
    ).toHaveAttribute('href', '/ogabassey/search?q=iPad%20Air');
    expect(
      screen.getByRole('link', { name: /manage ogabassey assurance/i })
    ).toHaveAttribute('href', '/ogabassey/account/orders/order-1/insurance');
  });

  it("formats item prices with each order's stored currency", () => {
    render(
      <OgabasseyV2PurchaseHistory
        orders={[
          {
            created_at: '2026-07-01T00:00:00.000Z',
            currency: 'USD',
            id: 'order-1',
            items: [
              {
                id: 'item-1',
                name: 'iPhone 16 Pro',
                price: 4500,
                quantity: 2,
              },
            ],
            order_number: 'BAC-1001',
            total: 9000,
          },
        ]}
      />
    );

    expect(mockFormatCurrency).not.toHaveBeenCalled();
    expect(screen.getByText(/\$4,500\.00/)).toBeInTheDocument();
  });

  it('falls back to the storefront currency hook when order currency is absent', () => {
    render(
      <OgabasseyV2PurchaseHistory
        orders={[
          {
            created_at: '2026-07-01T00:00:00.000Z',
            id: 'order-1',
            items: [
              {
                id: 'item-1',
                name: 'iPhone 16 Pro',
                price: 4500,
                quantity: 2,
              },
            ],
            order_number: 'BAC-1001',
            total: 9000,
          },
        ]}
      />
    );

    expect(mockFormatCurrency).toHaveBeenCalledWith(4500);
    expect(screen.getByText(/USD 4500/)).toBeInTheDocument();
  });

  it('falls back to the storefront currency hook when order currency is unsupported', () => {
    render(
      <OgabasseyV2PurchaseHistory
        orders={[
          {
            created_at: '2026-07-01T00:00:00.000Z',
            currency: 'XXX',
            id: 'order-1',
            items: [
              {
                id: 'item-1',
                name: 'iPhone 16 Pro',
                price: 4500,
                quantity: 2,
              },
            ],
            order_number: 'BAC-1001',
            total: 9000,
          },
        ]}
      />
    );

    expect(mockFormatCurrency).toHaveBeenCalledWith(4500);
    expect(screen.getByText(/USD 4500/)).toBeInTheDocument();
  });
});
