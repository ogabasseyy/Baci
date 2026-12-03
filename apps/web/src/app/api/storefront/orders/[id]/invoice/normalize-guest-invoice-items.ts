import {
  itemizeReceiptAssurance,
  type ReceiptOrder,
} from '@baci/shared/receipt';
import { toFiniteNumber } from '@/lib/immediate-order/order-item-primitives';

interface TrackingOrderItemRow {
  product_name?: string | null;
  name?: string | null;
  variant_name?: string | null;
  condition?: string | null;
  quantity?: number | null;
  price?: number | null;
  assurance_fee?: number | null;
  line_extension_amount?: number | null;
}

export function normalizeGuestInvoiceItems(
  rawItems: unknown
): ReceiptOrder['items'] {
  if (!Array.isArray(rawItems)) return [];

  // The tracking RPC projects public item names, options and amounts.
  // Staff-entered descriptions, SKUs and device IDs stay on the account copy.
  return itemizeReceiptAssurance(
    rawItems.map((entry) => {
      const item = (entry ?? {}) as TrackingOrderItemRow;
      const extension =
        item.line_extension_amount == null
          ? null
          : toFiniteNumber(item.line_extension_amount);
      return {
        product_name: item.product_name || item.name || 'Item',
        variant_name: item.variant_name ?? null,
        condition: item.condition ?? null,
        // Keep stored amounts without inventing a unit for a voided line.
        quantity: Math.max(0, toFiniteNumber(item.quantity) ?? 0),
        price: toFiniteNumber(item.price) ?? 0,
        assurance_fee: Math.max(0, toFiniteNumber(item.assurance_fee) ?? 0),
        ...(extension != null ? { line_extension_amount: extension } : {}),
      };
    })
  );
}
