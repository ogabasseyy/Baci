import { sanitizeText } from '@/lib/sanitize-core';
import type { JumiaOrder, JumiaOrderItem } from '@/schemas/jumia';
import {
  calculateJumiaOrderMoney,
  calculateJumiaOrderMoneyWithoutDiagnostics,
  type JumiaOrderMoney,
  mapJumiaPaymentStatus,
} from './order-sync-money';

export const JUMIA_EXTERNAL_SOURCE = 'jumia';
const JUMIA_ORDER_NUMBER_PREFIX = 'JUMIA-';

export type CanonicalShippingStatus =
  | 'delivered'
  | 'shipped'
  | 'cancelled'
  | 'returned'
  | 'processing'
  | 'pending';

export function getCustomerName(order: JumiaOrder) {
  const address = order.shippingAddress;
  const name = `${address.firstName || ''} ${address.lastName || ''}`.trim();
  return sanitizeText(name || 'Jumia Customer', 200);
}

export function mapJumiaShippingStatus(
  status: string
): CanonicalShippingStatus {
  const normalized = status.toLowerCase();
  if (normalized.includes('cancel') || normalized.includes('fail'))
    return 'cancelled';
  if (normalized.includes('return')) return 'returned';
  if (normalized.includes('delivered')) return 'delivered';
  if (normalized.includes('shipped') || normalized.includes('ready'))
    return 'shipped';
  if (normalized.includes('pack') || normalized.includes('process'))
    return 'processing';
  return 'pending';
}

export function buildJumiaOrderNumber(orderNumber: string): string {
  const normalized = sanitizeText(orderNumber, 120).trim().toUpperCase();
  if (!normalized)
    throw new Error('Cannot build Jumia order number from empty input');
  return normalized.startsWith(JUMIA_ORDER_NUMBER_PREFIX)
    ? normalized
    : `${JUMIA_ORDER_NUMBER_PREFIX}${normalized}`;
}

function buildMarketplaceEmail(orderId: string) {
  const safeId = orderId.replace(/[^a-zA-Z0-9._-]/g, '-').toLowerCase();
  return `jumia-${safeId}@marketplace.usebaci.local`;
}

export function sanitizeShippingAddress(
  address: JumiaOrder['shippingAddress']
) {
  return {
    firstName: sanitizeText(address.firstName, 120),
    lastName: sanitizeText(address.lastName, 120),
    address: sanitizeText(address.address, 500),
    city: sanitizeText(address.city, 160),
    postalCode: sanitizeText(address.postalCode || '', 40),
    ward: sanitizeText(address.ward || '', 160),
    region: sanitizeText(address.region, 160),
    countryName: sanitizeText(address.countryName, 160),
  };
}

export function sanitizeHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Provider-derived fields only. Storage identity, tracking and timestamps
 * for the import itself belong to the caller's authorized storage boundary. */
export function buildJumiaCanonicalFields(
  order: JumiaOrder,
  items: JumiaOrderItem[]
) {
  return projectJumiaCanonicalFields(order, items, () =>
    calculateJumiaOrderMoney(order.id, order.totalAmount.value, items)
  );
}

/** Evidence-only projection must not disclose provider diagnostics. */
export function buildJumiaCanonicalFieldsWithoutDiagnostics(
  order: JumiaOrder,
  items: JumiaOrderItem[]
) {
  return projectJumiaCanonicalFields(order, items, () =>
    calculateJumiaOrderMoneyWithoutDiagnostics(order.totalAmount.value, items)
  );
}

function projectJumiaCanonicalFields(
  order: JumiaOrder,
  items: JumiaOrderItem[],
  calculateMoney: () => JumiaOrderMoney
) {
  if (items.length === 0) {
    throw new Error(
      `Cannot build canonical Jumia order ${order.id} (${order.number}) without order items`
    );
  }
  const money = calculateMoney();
  const shippingAddress = sanitizeShippingAddress(order.shippingAddress);
  const jumiaOrderNumber = sanitizeText(order.number, 120);
  const jumiaStatus = sanitizeText(order.status, 80);
  const shippingStatus = mapJumiaShippingStatus(jumiaStatus);

  return {
    order_number: buildJumiaOrderNumber(order.number),
    customer_name: getCustomerName(order),
    customer_email: buildMarketplaceEmail(order.id),
    customer_phone: '',
    shipping_status: shippingStatus,
    payment_status: mapJumiaPaymentStatus(shippingStatus, order.isPrepayment),
    total: money.total,
    subtotal: money.subtotal,
    shipping_fee: money.shippingFee,
    tax_amount: money.taxAmount,
    discount_amount: money.discountAmount,
    currency: order.totalAmount.currency,
    original_currency: order.totalAmount.currency,
    original_total: money.originalTotal,
    notes: `Imported from Jumia order ${jumiaOrderNumber}`,
    shipping_address: {
      address: shippingAddress.address,
      address_line1: shippingAddress.address,
      city: shippingAddress.city,
      state: shippingAddress.region,
      postal_code: shippingAddress.postalCode,
      country: shippingAddress.countryName,
    },
    created_at: order.createdAt,
    updated_at: order.updatedAt,
    jumia_order_number: jumiaOrderNumber,
    jumia_status: jumiaStatus,
    expected_item_count: items.length,
  };
}

export function buildJumiaImportItemFields(items: JumiaOrderItem[]) {
  return items.map((item, index) => ({
    product_id: null,
    name: sanitizeText(item.product.name, 300),
    price: item.paidPrice ?? item.itemPrice,
    quantity: 1,
    image_url: sanitizeHttpsUrl(item.product.imageUrl),
    line_id: index + 1,
    line_extension_amount: item.paidPrice ?? item.itemPrice,
    item_description: sanitizeText(item.product.name, 300),
    sellers_item_id: sanitizeText(item.product.sellerSku, 120),
    fulfillment_data: {
      source_platform: JUMIA_EXTERNAL_SOURCE,
      jumia_order_item_id: item.id,
      seller_sku: sanitizeText(item.product.sellerSku, 120),
      status: sanitizeText(item.status, 80),
    },
  }));
}
