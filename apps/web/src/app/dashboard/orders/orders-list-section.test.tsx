import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Order } from './actions';
import { OrdersListSection } from './orders-list-section';

vi.mock('./orders-list-card', () => ({
  OrdersListCard: ({
    businessName,
    customDomain,
    hasAnyOrders,
    isPublished,
    slug,
    onManageJumia,
  }: {
    businessName?: string | null;
    customDomain?: string | null;
    hasAnyOrders?: boolean;
    isPublished?: boolean | null;
    slug?: string | null;
    onManageJumia: (order: Order) => void;
  }) => (
    <div
      data-business-name={businessName ?? ''}
      data-custom-domain={customDomain ?? ''}
      data-has-any-orders={String(hasAnyOrders)}
      data-is-published={String(isPublished)}
      data-slug={slug ?? ''}
      data-testid="orders-list-card"
    >
      <button
        onClick={() =>
          onManageJumia({
            id: 'order-1',
            jumiaOrderId: 'jumia-order-99',
            orderNumber: 'ORD-001',
            customerName: 'Ada Lovelace',
            total: 25000,
            currency: 'NGN',
            shippingStatus: 'Pending',
            paymentStatus: 'Pending',
            paymentMethod: 'card',
            date: 'Mar 23, 2026',
            createdAt: 1,
            source: 'jumia',
            items: [],
          })
        }
        type="button"
      >
        Manage Jumia
      </button>
    </div>
  ),
}));

vi.mock('@/components/jumia/order-manager-modal', () => ({
  OrderManagerModal: ({
    orderId,
    orderNumber,
    integrationId,
    canManage,
    onClose,
  }: {
    orderId: string;
    orderNumber: string;
    integrationId: string;
    canManage: boolean;
    onClose: () => void;
  }) => (
    <div data-testid="jumia-order-modal">
      <span>{`${orderId}:${orderNumber}:${integrationId}:${canManage}`}</span>
      <button onClick={onClose} type="button">
        Close modal
      </button>
    </div>
  ),
}));

function renderSection(
  overrides: Partial<React.ComponentProps<typeof OrdersListSection>> = {}
) {
  const toast = vi.fn();
  const result = render(
    <OrdersListSection
      merchant={{
        business_name: 'Kemi Style',
        custom_domain: 'kemistyle.com',
        is_published: true,
        slug: 'kemi-style',
      }}
      filteredOrders={[]}
      hasAnyOrders={false}
      selectedOrders={new Set()}
      ordersLoading={false}
      ordersError={null}
      jumiaConnectLoading={false}
      jumiaConnectError={null}
      jumiaIntegrationsCount={1}
      getIntegrationIdForOrder={() => 'int-1'}
      canManageIntegrations={true}
      onSelectAll={vi.fn()}
      onSelectOrder={vi.fn()}
      onStatusUpdate={vi.fn()}
      onMarkPaid={vi.fn()}
      onMarkUnpaid={vi.fn()}
      onFulfillOrders={vi.fn()}
      onDeleteSelected={vi.fn()}
      formatCurrency={(amount) => `₦${amount}`}
      toast={toast}
      {...overrides}
    />
  );

  return { ...result, toast };
}

describe('OrdersListSection', () => {
  it('forwards merchant sharing metadata and order existence to OrdersListCard', () => {
    renderSection({ hasAnyOrders: true });

    const card = screen.getByTestId('orders-list-card');
    expect(card).toHaveAttribute('data-business-name', 'Kemi Style');
    expect(card).toHaveAttribute('data-custom-domain', 'kemistyle.com');
    expect(card).toHaveAttribute('data-has-any-orders', 'true');
    expect(card).toHaveAttribute('data-is-published', 'true');
    expect(card).toHaveAttribute('data-slug', 'kemi-style');
  });

  it('opens and closes OrderManagerModal when a single Jumia integration resolves', () => {
    const { toast } = renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Manage Jumia' }));

    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByTestId('jumia-order-modal')).toHaveTextContent(
      'jumia-order-99:ORD-001:int-1:true'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    expect(screen.queryByTestId('jumia-order-modal')).not.toBeInTheDocument();
  });

  it('shows a loading toast when Jumia integrations are still loading', () => {
    const { toast } = renderSection({ jumiaConnectLoading: true });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Jumia' }));

    expect(toast).toHaveBeenCalledWith({
      title: 'Loading Jumia integration',
      description: 'Fetching integration details...',
    });
    expect(screen.queryByTestId('jumia-order-modal')).not.toBeInTheDocument();
  });

  it('shows an error toast when loading Jumia integrations failed', () => {
    const { toast } = renderSection({
      jumiaConnectError: 'Network timeout',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Jumia' }));

    expect(toast).toHaveBeenCalledWith({
      title: 'Jumia Connection Failed',
      description: 'Network timeout. Please refresh to retry.',
      variant: 'destructive',
    });
    expect(screen.queryByTestId('jumia-order-modal')).not.toBeInTheDocument();
  });

  it('shows a not-connected toast when no Jumia integrations exist', () => {
    const { toast } = renderSection({ jumiaIntegrationsCount: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Jumia' }));

    expect(toast).toHaveBeenCalledWith({
      title: 'Jumia Not Connected',
      description:
        'No active Jumia integration found. Connect your Jumia account first.',
      variant: 'destructive',
    });
    expect(screen.queryByTestId('jumia-order-modal')).not.toBeInTheDocument();
  });

  it('shows an ambiguous-shop toast when integration ID cannot be resolved', () => {
    const { toast } = renderSection({
      getIntegrationIdForOrder: () => null,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Jumia' }));

    expect(toast).toHaveBeenCalledWith({
      title: 'Multiple Jumia shops',
      description:
        'Multiple Jumia integrations found. Please manage this order from the Channels page.',
      variant: 'destructive',
    });
    expect(screen.queryByTestId('jumia-order-modal')).not.toBeInTheDocument();
  });
});
