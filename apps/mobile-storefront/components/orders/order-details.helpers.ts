import type { OrderRow } from '@/lib/validation';
import type { OrderDetails, RawOrderDetails } from './OrderDetailsScreen.types';

export function formatOrderDetailsDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getOrderTrackingUrl(
  trackingNumber?: string,
  shippingProvider?: string
): string | undefined {
  if (!trackingNumber) return undefined;

  const encoded = encodeURIComponent(trackingNumber);
  const providerUrls: Record<string, string> = {
    topship: `https://topship.africa/track/${encoded}`,
    gigl: `https://giglogistics.com/track/${encoded}`,
    dhl: `https://www.dhl.com/en/express/tracking.html?AWB=${encoded}`,
    fedex: `https://www.fedex.com/fedextrack/?trknbr=${encoded}`,
    ups: `https://www.ups.com/track?tracknum=${encoded}`,
  };

  return shippingProvider
    ? providerUrls[shippingProvider.toLowerCase()]
    : undefined;
}

function parseRealtimeNumber(
  value: number | string | null | undefined
): number | null | undefined {
  if (value === undefined || value === null) return value;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function mergeOrderRealtimeUpdate(
  prevOrder: OrderDetails,
  incoming: OrderRow
): OrderDetails {
  const parsedTotal = parseRealtimeNumber(incoming.total);
  const parsedAmountPaid = parseRealtimeNumber(incoming.amount_paid);
  const parsedWalletAmountUsed = parseRealtimeNumber(
    incoming.wallet_amount_used
  );

  return {
    ...prevOrder,
    total: typeof parsedTotal === 'number' ? parsedTotal : prevOrder.total,
    amount_paid:
      parsedAmountPaid === undefined ? prevOrder.amount_paid : parsedAmountPaid,
    wallet_amount_used:
      parsedWalletAmountUsed === undefined
        ? prevOrder.wallet_amount_used
        : parsedWalletAmountUsed,
    cancelled_at:
      incoming.cancelled_at === undefined
        ? prevOrder.cancelled_at
        : incoming.cancelled_at,
    shipping_status: incoming.shipping_status ?? prevOrder.shipping_status,
    tracking_number: incoming.tracking_number ?? prevOrder.tracking_number,
    shipping_provider:
      incoming.shipping_provider ?? prevOrder.shipping_provider,
    updated_at: incoming.updated_at ?? prevOrder.updated_at,
    payment_status: incoming.payment_status ?? prevOrder.payment_status,
    payment_method: incoming.payment_method ?? prevOrder.payment_method,
  };
}

export function mapOrderDetails(data: RawOrderDetails): OrderDetails {
  return {
    ...data,
    items: (data.order_items ?? []).map((item) => {
      const product = Array.isArray(item.products)
        ? item.products[0]
        : item.products;

      return {
        id: item.id,
        product_id: item.product_id,
        product_name: item.name,
        product_slug: product?.slug ?? '',
        quantity: item.quantity,
        price: item.price,
        condition: item.condition,
        variant_name: item.variant_name,
        image_url: product?.images?.[0],
        has_assurance: item.has_assurance,
        assurance_fee: item.assurance_fee,
      };
    }),
  };
}
