'use client';

import { useState } from 'react';
import { OrderManagerModal } from '@/components/jumia/order-manager-modal';
import type { useToast } from '@/hooks/use-toast';
import type { Order, ShippingStatus } from './actions';
import { OrdersListCard } from './orders-list-card';

type ToastFn = (
  props: Parameters<ReturnType<typeof useToast>['toast']>[0]
) => unknown;

interface OrdersListSectionMerchant {
  business_name?: string | null;
  custom_domain?: string | null;
  is_published?: boolean | null;
  slug?: string | null;
}

interface OrdersListSectionProps {
  merchant?: OrdersListSectionMerchant | null;
  filteredOrders: Order[];
  hasAnyOrders: boolean;
  selectedOrders: Set<string>;
  ordersLoading: boolean;
  ordersError: string | null;
  jumiaConnectLoading: boolean;
  jumiaConnectError: string | null;
  jumiaIntegrationsCount: number;
  getIntegrationIdForOrder: (order: Order) => string | null;
  canManageIntegrations: boolean;
  onSelectAll: (isSelected: boolean) => void;
  onSelectOrder: (orderNumber: string, isSelected: boolean) => void;
  onStatusUpdate: (orderNumber: string, newStatus: ShippingStatus) => void;
  onMarkPaid: () => void;
  onMarkUnpaid: () => void;
  onFulfillOrders: () => void;
  onDeleteSelected: () => void;
  formatCurrency: (amount: number, currency?: string | null) => string;
  toast: ToastFn;
}

export function OrdersListSection({
  merchant,
  filteredOrders,
  hasAnyOrders,
  selectedOrders,
  ordersLoading,
  ordersError,
  jumiaConnectLoading,
  jumiaConnectError,
  jumiaIntegrationsCount,
  getIntegrationIdForOrder,
  canManageIntegrations,
  onSelectAll,
  onSelectOrder,
  onStatusUpdate,
  onMarkPaid,
  onMarkUnpaid,
  onFulfillOrders,
  onDeleteSelected,
  formatCurrency,
  toast,
}: OrdersListSectionProps) {
  const [selectedJumiaOrder, setSelectedJumiaOrder] = useState<Order | null>(
    null
  );

  const handleManageJumia = (order: Order) => {
    if (jumiaConnectLoading) {
      toast({
        title: 'Loading Jumia integration',
        description: 'Fetching integration details...',
      });
      return;
    }
    if (jumiaConnectError) {
      toast({
        title: 'Jumia Connection Failed',
        description: `${jumiaConnectError}. Please refresh to retry.`,
        variant: 'destructive',
      });
      return;
    }
    if (jumiaIntegrationsCount === 0) {
      toast({
        title: 'Jumia Not Connected',
        description:
          'No active Jumia integration found. Connect your Jumia account first.',
        variant: 'destructive',
      });
      return;
    }
    const resolvedId = getIntegrationIdForOrder(order);
    if (!resolvedId) {
      toast({
        title: 'Multiple Jumia shops',
        description:
          'Multiple Jumia integrations found. Please manage this order from the Channels page.',
        variant: 'destructive',
      });
      return;
    }
    setSelectedJumiaOrder(order);
  };

  const selectedJumiaIntegrationId = selectedJumiaOrder
    ? getIntegrationIdForOrder(selectedJumiaOrder)
    : null;

  return (
    <>
      <OrdersListCard
        businessName={merchant?.business_name}
        customDomain={merchant?.custom_domain}
        filteredOrders={filteredOrders}
        hasAnyOrders={hasAnyOrders}
        isPublished={merchant?.is_published}
        selectedOrders={selectedOrders}
        slug={merchant?.slug}
        ordersLoading={ordersLoading}
        ordersError={ordersError}
        onSelectAll={onSelectAll}
        onSelectOrder={onSelectOrder}
        onStatusUpdate={onStatusUpdate}
        jumiaConnectLoading={jumiaConnectLoading}
        onManageJumia={handleManageJumia}
        onMarkPaid={onMarkPaid}
        onMarkUnpaid={onMarkUnpaid}
        onFulfillOrders={onFulfillOrders}
        onDeleteSelected={onDeleteSelected}
        formatCurrency={formatCurrency}
      />

      {selectedJumiaOrder && selectedJumiaIntegrationId && (
        <OrderManagerModal
          onClose={() => setSelectedJumiaOrder(null)}
          orderId={selectedJumiaOrder.jumiaOrderId ?? selectedJumiaOrder.id}
          orderNumber={selectedJumiaOrder.orderNumber}
          integrationId={selectedJumiaIntegrationId}
          canManage={canManageIntegrations}
        />
      )}
    </>
  );
}
