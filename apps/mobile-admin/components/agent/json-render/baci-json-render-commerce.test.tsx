import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

import { baciCommerceRenderComponents } from './baci-json-render-commerce';

const baseCtx = {
  element: {} as never,
  emit: vi.fn(),
  on: vi.fn(),
  bindings: undefined,
  loading: false,
};

describe('baciCommerceRenderComponents', () => {
  it('renders MetricTile, OrderItemTile, ProductItemTile, and Callout with optional fields', () => {
    const { MetricTile, OrderItemTile, ProductItemTile, Callout } =
      baciCommerceRenderComponents;

    render(
      <>
        <MetricTile
          {...baseCtx}
          props={{
            label: 'Today Sales',
            value: 'NGN 120,000',
            badge: '+12%',
            sublabel: '4 orders',
            tone: 'success',
          }}
        />
        <OrderItemTile
          {...baseCtx}
          props={{
            orderNumber: '#ORD-42',
            customerName: 'Ada',
            meta: 'Ikeja',
            totalLabel: 'NGN 45,000',
            paymentStatus: 'partially_paid',
            shippingStatus: 'out_for_delivery',
          }}
        />
        <ProductItemTile
          {...baseCtx}
          props={{
            name: 'Fast Charger',
            sku: 'FC-01',
            priceLabel: 'NGN 15,000',
            stockLabel: '4 left',
            statusTone: 'warning',
          }}
        />
        <Callout
          {...baseCtx}
          props={{
            title: 'Low Stock Alert',
            message: 'Restock soon',
            tone: 'warning',
          }}
        />
      </>
    );

    expect(screen.getByText('Today Sales')).toBeTruthy();
    expect(screen.getByText('NGN 120,000')).toBeTruthy();
    expect(screen.getByText('+12%')).toBeTruthy();
    expect(screen.getByText('#ORD-42')).toBeTruthy();
    expect(screen.getByText('Ada · Ikeja')).toBeTruthy();
    expect(screen.getByText('SKU: FC-01')).toBeTruthy();
    expect(screen.getByText('Low Stock Alert')).toBeTruthy();
    expect(screen.getByText('Restock soon')).toBeTruthy();
  });

  it('emits press events for ActionButton across variants', () => {
    const emit = vi.fn();
    const { ActionButton } = baciCommerceRenderComponents;

    render(
      <ActionButton
        {...baseCtx}
        emit={emit}
        props={{ label: 'Send Reminder', variant: 'primary' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Send Reminder' }));
    expect(emit).toHaveBeenCalledWith('press');
  });
});
