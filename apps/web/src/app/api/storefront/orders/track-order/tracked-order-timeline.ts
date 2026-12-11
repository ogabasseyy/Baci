import {
  type CustomerOrderStatusKey,
  getCustomerOrderStatusKey,
} from '@baci/shared/lib/customer-order-status';

interface TimelineEvent {
  status: string;
  title: string;
  description: string;
  timestamp: string;
  icon:
    | 'order'
    | 'payment'
    | 'shipped'
    | 'delivered'
    | 'cancelled'
    | 'returned';
}

export function generateTrackedOrderTimeline(
  order: {
    payment_status: string;
    payment_method?: string | null;
    created_at: string;
    updated_at: string;
    paid_at?: string;
    shipped_at?: string;
    delivered_at?: string;
    cancelled_at?: string;
  },
  status: CustomerOrderStatusKey
): TimelineEvent[] {
  const timeline: TimelineEvent[] = [];
  const normalizedPayment = order.payment_status?.trim().toLowerCase();
  const isUnpaidPendingOrder =
    status === 'awaiting_payment' || status === 'payment_failed';

  // Order created / placed
  timeline.push({
    status: 'completed',
    title: isUnpaidPendingOrder ? 'Order Created' : 'Order Placed',
    description: isUnpaidPendingOrder
      ? 'Order created — waiting for payment confirmation'
      : 'Your order has been received',
    timestamp: order.created_at,
    icon: 'order',
  });

  // Payment
  if (normalizedPayment === 'paid') {
    timeline.push({
      status: 'completed',
      title: 'Payment Confirmed',
      description: 'Payment has been successfully processed',
      timestamp: order.paid_at || order.created_at,
      icon: 'payment',
    });
  } else if (normalizedPayment === 'failed') {
    timeline.push({
      status: 'failed',
      title: 'Payment Failed',
      description: 'There was an issue with your payment',
      timestamp: order.created_at,
      icon: 'payment',
    });
  } else if (
    getCustomerOrderStatusKey(undefined, {
      paymentStatus: order.payment_status,
      paymentMethod: order.payment_method,
    }) === 'awaiting_payment'
  ) {
    timeline.push({
      status: 'current',
      title: 'Awaiting Payment',
      description: 'We are waiting for payment confirmation',
      timestamp: order.created_at,
      icon: 'payment',
    });
  }

  if (status === 'cancelled') {
    timeline.push({
      status: 'failed',
      title: 'Cancelled',
      description: 'This order has been cancelled',
      timestamp: order.cancelled_at || order.updated_at || order.created_at,
      icon: 'cancelled',
    });

    return timeline;
  }

  if (['shipped', 'delivered', 'returned'].includes(status)) {
    timeline.push({
      status: status === 'shipped' ? 'current' : 'completed',
      title: 'On the way',
      description: 'Your order has left the merchant and is on the way to you',
      timestamp: order.shipped_at || '',
      icon: 'shipped',
    });
  } else if (order.payment_status === 'paid') {
    timeline.push({
      status: 'pending',
      title: 'On the way',
      description: 'Tracking will appear once the merchant ships your order',
      timestamp: '',
      icon: 'shipped',
    });
  }

  if (status === 'delivered') {
    timeline.push({
      status: 'completed',
      title: 'Delivered',
      description: 'Your order has been delivered',
      timestamp: order.delivered_at || '',
      icon: 'delivered',
    });
  } else if (status === 'shipped') {
    timeline.push({
      status: 'pending',
      title: 'Delivered',
      description: 'Awaiting delivery',
      timestamp: '',
      icon: 'delivered',
    });
  }

  if (status === 'returned') {
    timeline.push({
      status: 'current',
      title: 'Returned',
      description: 'This order was returned after delivery',
      timestamp: order.updated_at || order.delivered_at || order.created_at,
      icon: 'returned',
    });
  }

  return timeline;
}
