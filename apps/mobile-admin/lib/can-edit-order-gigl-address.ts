export interface OrderGiglStoredAddressSource {
  customer_name?: string | null;
  customer_phone?: string | null;
  selected_quote_id?: string | null;
  shipment_id?: string | null;
  shipping_address?: unknown;
  shipping_funding_source?: string | null;
  tracking_number?: string | null;
}

export function canEditOrderGiglAddress(order?: OrderGiglStoredAddressSource) {
  return Boolean(
    order &&
      !order.shipment_id &&
      !order.tracking_number &&
      order.shipping_funding_source !== 'customer_checkout' &&
      (!order.selected_quote_id ||
        order.shipping_funding_source === 'merchant_wallet')
  );
}
