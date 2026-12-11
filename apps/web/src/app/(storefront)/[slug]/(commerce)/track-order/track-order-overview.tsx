import {
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Globe,
  Package,
  RotateCcw,
  Truck,
  XCircle,
} from 'lucide-react';
import { CancelOrderDialog } from '@/app/(storefront)/[slug]/(customer)/account/orders/[orderId]/cancel-order-dialog';
import { ThemedButton, ThemedCard } from '@/components/themed';
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TrackOrderProgress } from './track-order-progress';
import { TrackOrderStatusBadge } from './track-order-status-badge';
import type { OrderData } from './track-order-types';

const iconMap = {
  order: Package,
  payment: CreditCard,
  processing: Clock,
  shipped: Truck,
  delivered: CheckCircle2,
  cancelled: XCircle,
  returned: RotateCcw,
};

const formatDate = (dateString: string) => {
  if (!dateString) return '';
  return new Date(dateString).toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getStatusColor = (status: string) => {
  switch (status.toLowerCase()) {
    case 'completed':
    case 'delivered':
      return 'var(--store-primary)';
    case 'current':
    case 'processing':
    case 'shipped':
      return 'var(--store-accent)';
    case 'pending':
      return 'var(--muted)';
    case 'failed':
    case 'cancelled':
      return 'var(--destructive)';
    default:
      return 'var(--muted)';
  }
};

export function TrackOrderOverview({
  orderData,
  trackingToken,
  onCancelled,
}: {
  orderData: OrderData;
  trackingToken: string | null;
  onCancelled: () => void;
}) {
  const isPaymentPending =
    orderData.order.status === 'awaiting_payment' ||
    orderData.order.status === 'payment_failed';
  return (
    <>
      {/* Order Header */}
      <ThemedCard className="tracking-overview">
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
            <div className="space-y-1">
              <h2 className="text-xl font-bold break-words">
                Order {orderData.order.order_number}
              </h2>
              <p className="text-sm text-muted-foreground">
                {isPaymentPending ? 'Created' : 'Placed'} on{' '}
                {formatDate(orderData.order.created_at)}
              </p>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Globe className="size-4" />
                <span className="text-sm">via Website</span>
              </div>
            </div>
            <div>
              <TrackOrderStatusBadge status={orderData.order.status} />
            </div>
          </div>

          <TrackOrderProgress
            status={orderData.order.status}
            latestUpdate={formatDate(
              [...orderData.timeline].reverse().find((event) => event.timestamp)
                ?.timestamp ||
                orderData.order.updated_at ||
                orderData.order.created_at
            )}
          />

          <div className="flex flex-wrap items-center justify-end gap-4">
            {orderData.order.can_cancel && trackingToken ? (
              <CancelOrderDialog
                orderId={orderData.order.id}
                trackingToken={trackingToken}
                triggerClassName="w-auto"
                onCancelled={onCancelled}
              />
            ) : null}
            {orderData.estimated_delivery && (
              <div className="text-right">
                <p className="text-sm text-muted-foreground">
                  Estimated Delivery
                </p>
                <p className="font-medium">
                  {new Date(
                    orderData.estimated_delivery.min
                  ).toLocaleDateString('en-NG', {
                    month: 'short',
                    day: 'numeric',
                  })}{' '}
                  -{' '}
                  {new Date(
                    orderData.estimated_delivery.max
                  ).toLocaleDateString('en-NG', {
                    month: 'short',
                    day: 'numeric',
                  })}
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </ThemedCard>

      {/* Timeline */}
      <ThemedCard>
        <CardHeader>
          <CardTitle>Order Status</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="relative">
            {orderData.timeline.map((event, index) => {
              const Icon = iconMap[event.icon];
              const color = getStatusColor(event.status);
              const isPending = event.status === 'pending';
              const isCurrent =
                event.status === 'current' ||
                event.status === 'processing' ||
                event.status === 'shipped';

              // Use composite key: timestamp+title is stable and unique
              const stableKey = event.timestamp
                ? `${event.timestamp}-${event.title}`
                : `${event.title}-${index}`;
              return (
                <div key={stableKey} className="flex gap-4 pb-8 last:pb-0">
                  <div className="relative flex flex-col items-center">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center ${isCurrent ? 'animate-pulse' : ''}`}
                      style={{
                        backgroundColor: color,
                        color: isPending ? 'var(--muted-foreground)' : 'white',
                      }}
                    >
                      <Icon className="size-5" />
                    </div>
                    {index < orderData.timeline.length - 1 && (
                      <div
                        className="absolute top-10 w-0.5 h-full"
                        style={{
                          backgroundColor:
                            event.status === 'completed'
                              ? 'var(--store-primary)'
                              : 'var(--muted)',
                        }}
                      />
                    )}
                  </div>
                  <div className="flex-1 pt-1">
                    <p className="font-medium">{event.title}</p>
                    <p className="text-sm text-muted-foreground">
                      {event.description}
                    </p>
                    {event.timestamp && (
                      <p className="text-xs text-muted-foreground mt-1">
                        {formatDate(event.timestamp)}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {orderData.shipping_tracking && (
            <div
              className="mt-6 p-4 rounded-lg"
              style={{
                backgroundColor:
                  'color-mix(in srgb, var(--store-primary) 10%, transparent)',
              }}
            >
              <p
                className="font-medium"
                style={{ color: 'var(--store-primary)' }}
              >
                Tracking Information
              </p>
              <p
                className="text-sm mt-1"
                style={{ color: 'var(--store-primary)' }}
              >
                {orderData.shipping_tracking.provider}:{' '}
                {orderData.shipping_tracking.tracking_number}
              </p>
              <ThemedButton
                variant="link"
                className="p-0 h-auto mt-2"
                style={{ color: 'var(--store-primary)' }}
                asChild
              >
                <a
                  href={orderData.shipping_tracking.tracking_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Track with carrier <ExternalLink className="ml-1 size-3" />
                </a>
              </ThemedButton>
            </div>
          )}
        </CardContent>
      </ThemedCard>
    </>
  );
}
