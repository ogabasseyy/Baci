'use client';

import { ChevronDown, MessageCircle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { BagLoader } from '@/components/ui/bag-loader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { buildStoreShareLinks } from '@/lib/store-share-links';
import type { Order, ShippingStatus } from './actions';
import { OrderCard } from './order-card';

export function OrdersListCard({
  businessName,
  customDomain,
  filteredOrders,
  hasAnyOrders = true,
  isPublished,
  selectedOrders,
  slug,
  ordersLoading,
  ordersError,
  onSelectAll,
  onSelectOrder,
  onStatusUpdate,
  onManageJumia,
  jumiaConnectLoading,
  onMarkPaid,
  onMarkUnpaid,
  onFulfillOrders,
  onDeleteSelected,
  formatCurrency,
}: {
  businessName?: string | null;
  customDomain?: string | null;
  filteredOrders: Order[];
  hasAnyOrders?: boolean;
  isPublished?: boolean | null;
  selectedOrders: Set<string>;
  slug?: string | null;
  ordersLoading: boolean;
  ordersError: string | null;
  onSelectAll: (isSelected: boolean) => void;
  onSelectOrder: (orderNumber: string, isSelected: boolean) => void;
  onStatusUpdate: (orderNumber: string, newStatus: ShippingStatus) => void;
  onManageJumia: (order: Order) => void;
  jumiaConnectLoading?: boolean;
  onMarkPaid: () => void;
  onMarkUnpaid: () => void;
  onFulfillOrders: () => void;
  onDeleteSelected: () => void;
  formatCurrency: (amount: number, currency?: string | null) => string;
}) {
  const shareLinks = isPublished
    ? buildStoreShareLinks(slug, businessName, customDomain)
    : null;
  const allSelected =
    filteredOrders.length > 0 && selectedOrders.size === filteredOrders.length;
  const partiallySelected =
    selectedOrders.size > 0 && selectedOrders.size < filteredOrders.length;
  const hasSelectedOrders = selectedOrders.size > 0;

  return (
    <Card className="glass border-slate-800/70 bg-white/60 backdrop-blur-xl dark:bg-black/40">
      <CardHeader className="border-b border-blue-200/50 px-4 pb-0 pt-4 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="text-xl font-bold">Recent Orders</h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1"
                disabled={!hasSelectedOrders}
              >
                <span className="sr-only sm:not-sr-only sm:whitespace-nowrap">
                  Bulk Actions
                </span>
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onMarkPaid}>
                Mark as Paid
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onMarkUnpaid}>
                Mark as Unpaid
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onFulfillOrders}>
                Fulfill Orders
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-red-600"
                onSelect={(event) => {
                  event.preventDefault();

                  if (
                    window.confirm(
                      `Delete ${selectedOrders.size} selected order${selectedOrders.size === 1 ? '' : 's'} from this view?`
                    )
                  ) {
                    onDeleteSelected();
                  }
                }}
              >
                Delete Selected
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex items-center gap-2 py-4">
          <Checkbox
            id="select-all"
            onCheckedChange={(checked) => onSelectAll(checked === true)}
            checked={
              allSelected ? true : partiallySelected ? 'indeterminate' : false
            }
            aria-label="Select all orders"
          />
          <label htmlFor="select-all" className="text-sm font-medium">
            Select All
          </label>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4">
          {ordersLoading ? (
            <div className="flex h-64 items-center justify-center">
              <BagLoader size={32} />
            </div>
          ) : ordersError ? (
            <Alert variant="destructive" className="m-4">
              <AlertTitle>Failed to Load Orders</AlertTitle>
              <AlertDescription>
                {ordersError} Please try again.
                <Button
                  variant="link"
                  className="ml-2 h-auto p-0"
                  onClick={() => window.location.reload()}
                >
                  Refresh
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-2">
              {filteredOrders.length > 0 ? (
                filteredOrders.map((order) => (
                  <OrderCard
                    key={order.orderNumber}
                    order={order}
                    isSelected={selectedOrders.has(order.orderNumber)}
                    onSelect={onSelectOrder}
                    onStatusUpdate={onStatusUpdate}
                    onManageJumia={onManageJumia}
                    jumiaConnectLoading={jumiaConnectLoading}
                    formatCurrency={formatCurrency}
                  />
                ))
              ) : !hasAnyOrders && shareLinks ? (
                <div className="m-4 flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 text-center">
                  <p className="font-semibold text-base">
                    Your first order is one share away
                  </p>
                  <p className="max-w-sm text-muted-foreground text-sm">
                    Share your store link on WhatsApp Status or send it to
                    customers so they can browse and order directly.
                  </p>
                  <Button asChild size="sm">
                    <a
                      href={shareLinks.whatsappShareUrl}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      <MessageCircle className="mr-1.5 size-4" />
                      Share Store on WhatsApp
                    </a>
                  </Button>
                </div>
              ) : !hasAnyOrders ? (
                <Alert className="m-4">
                  <AlertTitle>No orders yet</AlertTitle>
                  <AlertDescription>
                    Publish your store to start taking orders from customers.
                  </AlertDescription>
                </Alert>
              ) : (
                <Alert className="m-4">
                  <AlertTitle>No orders found</AlertTitle>
                  <AlertDescription>
                    No orders match the current filters.
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
