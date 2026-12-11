import {
  type CustomerOrderStatusKey,
  getCustomerOrderStatusKey,
} from '@baci/shared/lib/customer-order-status';
import type { loadTrackingAmendment } from '@/lib/orders/paid-order-amendment-document';
import { generateTrackedOrderTimeline } from './tracked-order-timeline';

interface ShippingAddress {
  address?: string;
  city?: string;
  state?: string;
}

interface OrderItemRow {
  id: string;
  product_id: string;
  condition?: string | null;
  image_url?: string | null;
  name: string;
  variant_name?: string | null;
  quantity: number;
  price: number;
  product_images?: unknown;
}

export interface TrackedOrder {
  id: string;
  order_number: string;
  shipping_status: string;
  payment_status: string;
  subtotal: number;
  shipping_cost: number;
  discount_amount: number | null;
  tax_amount?: number | null;
  gift_wrapping_fee?: number | null;
  total: number;
  // Prior-payment evidence for wallet/savings-credited invoices.
  // Optional: older RPC projections omit it.
  amount_paid?: number | string | null;
  currency?: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string;
  customer_email: string;
  customer_phone?: string;
  shipping_address: ShippingAddress | string | null;
  tracking_number?: string | null;
  shipping_provider?: string | null;
  paid_at?: string;
  shipped_at?: string;
  delivered_at?: string;
  cancelled_at?: string;
  merchant_business_name?: string | null;
  merchant_logo_url?: string | null;
  merchant_support_email?: string | null;
  merchant_support_phone?: string | null;
  merchant_phone?: string | null;
  items?: OrderItemRow[] | null;
  shipping_state?: string;
  // Terminal after() delivery flag. Optional: older RPC projections
  // omit it.
  notification_delivered?: boolean | null;
  // Stored payment method. Optional: older RPC projections omit it.
  payment_method?: string | null;
  // SSoT cancellation gate from get_order_tracking (true only on token lookups).
  can_cancel?: boolean | null;
}

// Type-guard helper to safely extract first image URL from unknown product_images
function extractFirstImageUrl(productImages: unknown): string | null {
  if (!Array.isArray(productImages) || productImages.length === 0) {
    return null;
  }

  const first = productImages[0];

  // Handle string URL
  if (typeof first === 'string') {
    return first;
  }

  // Handle object with url property
  if (
    first &&
    typeof first === 'object' &&
    'url' in first &&
    typeof first.url === 'string'
  ) {
    return first.url;
  }

  return null;
}

export function buildTrackedOrderResponse(
  order: TrackedOrder,
  amendment:
    | NonNullable<
        Awaited<ReturnType<typeof loadTrackingAmendment>>
      >['amendment']
    | undefined,
  shouldMaskPii: boolean,
  inventoryConfirmed: boolean
) {
  const status = getCustomerOrderStatusKey(order.shipping_status, {
    paymentStatus: order.payment_status,
    paymentMethod: order.payment_method,
  });

  // Get shipping tracking if available
  let shippingTracking = null;
  if (order.tracking_number && order.shipping_provider) {
    shippingTracking = {
      provider: order.shipping_provider,
      tracking_number: order.tracking_number,
      tracking_url: getTrackingUrl(
        order.shipping_provider,
        order.tracking_number
      ),
    };
  }

  // Calculate estimated delivery
  const estimatedDelivery = calculateEstimatedDelivery(order, status);

  const shippingAddress = order.shipping_address;

  return {
    order: {
      id: order.id,
      ...(amendment ? { amendment } : {}),
      order_number: order.order_number,
      // Outward key, not the raw row: legacy `canceled` rows must read
      // as `cancelled` here (the timeline already normalizes), or
      // tracking consumers treat the order as placed/nonterminal.
      status,
      payment_status: order.payment_status,
      created_at: order.created_at,
      updated_at: order.updated_at,
      subtotal: order.subtotal,
      shipping_cost: order.shipping_cost,
      discount_amount: order.discount_amount,
      tax_amount: order.tax_amount ?? null,
      gift_wrapping_fee: order.gift_wrapping_fee ?? null,
      total: order.total,
      // Prior-payment evidence for credited (partially wallet/savings
      // covered) invoices: the RPC projects amount_paid, but this
      // response must forward it for guest classification.
      amount_paid: order.amount_paid ?? 0,
      currency: order.currency || 'NGN',
      // Terminal after() delivery (invoice artifacts built and proforma
      // emailed): mobile success screens gate invoice_generated on this
      // instead of claiming it at order creation. Absent on older RPC
      // projections, which read as not delivered.
      notification_delivered: order.notification_delivered ?? false,
      // Authoritative method + raw shipping status for the mobile
      // invoice_generated gate: the tracked path must prove the row
      // is an invoice order (not Pay-for-Me/POD opened with a
      // caller-controlled method) and see shipping cancellation,
      // exactly like the storefront lookup branch.
      payment_method: order.payment_method ?? null,
      shipping_status: order.shipping_status,
      inventory_confirmed: inventoryConfirmed,
      can_cancel: Boolean(order.can_cancel),
    },
    customer: {
      name: order.customer_name,
      email: shouldMaskPii
        ? maskEmail(order.customer_email)
        : order.customer_email,
      phone: shouldMaskPii
        ? maskPhone(order.customer_phone)
        : order.customer_phone,
    },
    shipping_address: {
      address:
        shippingAddress && typeof shippingAddress === 'object'
          ? shippingAddress.address
          : shippingAddress,
      city:
        shippingAddress && typeof shippingAddress === 'object'
          ? shippingAddress.city
          : '',
      state:
        shippingAddress && typeof shippingAddress === 'object'
          ? shippingAddress.state
          : '',
      country: 'Nigeria', // Simplified as it's typically Nigeria for this platform
    },
    items: (Array.isArray(order.items) ? order.items : []).map(
      (item: OrderItemRow) => ({
        id: item.id,
        product_id: item.product_id,
        product_name: item.name,
        condition: item.condition || null,
        variant_name: item.variant_name,
        quantity: item.quantity,
        unit_price: item.price,
        total_price: item.price * item.quantity,
        product_image:
          item.image_url || extractFirstImageUrl(item.product_images),
      })
    ),
    timeline: generateTrackedOrderTimeline(order, status),
    shipping_tracking: shippingTracking,
    estimated_delivery: estimatedDelivery,
    merchant: {
      name: order.merchant_business_name,
      logo: order.merchant_logo_url,
      support_email: order.merchant_support_email,
      support_phone: order.merchant_support_phone || order.merchant_phone,
    },
  };
}

function getTrackingUrl(provider: string, trackingNumber: string): string {
  const encodedTracking = encodeURIComponent(trackingNumber);
  const providers: Record<string, string> = {
    gigl: `https://giglogistics.com/track/${encodedTracking}`,
    topship: `https://topship.africa/track/${encodedTracking}`,

    dhl: `https://www.dhl.com/en/express/tracking.html?AWB=${encodedTracking}`,
    fedex: `https://www.fedex.com/fedextrack/?trknbr=${encodedTracking}`,
    ups: `https://www.ups.com/track?tracknum=${encodedTracking}`,
  };

  return providers[provider.toLowerCase()] || '#';
}

function calculateEstimatedDelivery(
  order: Pick<TrackedOrder, 'created_at' | 'shipping_state'>,
  status: CustomerOrderStatusKey
): { min: string; max: string } | null {
  if (
    [
      'delivered',
      'cancelled',
      'returned',
      'awaiting_payment',
      'payment_failed',
    ].includes(status)
  ) {
    return null;
  }

  const orderDate = new Date(order.created_at);

  // Estimate based on location (Nigerian logistics)
  const isLagos = order.shipping_state?.toLowerCase().includes('lagos');
  const minDays = isLagos ? 1 : 3;
  const maxDays = isLagos ? 3 : 7;

  const minDate = new Date(orderDate);
  minDate.setDate(minDate.getDate() + minDays);

  const maxDate = new Date(orderDate);
  maxDate.setDate(maxDate.getDate() + maxDays);

  return {
    min: minDate.toISOString(),
    max: maxDate.toISOString(),
  };
}

function maskEmail(email: string): string {
  if (!email?.includes('@')) return '***';
  const [local, domain] = email.split('@');
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

function maskPhone(phone?: string): string {
  if (!phone) return '';
  if (phone.length <= 4) return '****';
  return `${phone.slice(0, 4)}****${phone.slice(-2)}`;
}
