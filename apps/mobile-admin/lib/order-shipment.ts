import type { Order, OrderItem } from '@baci/shared';
import { getOrderFulfillmentIdentifierItems } from './order-fulfillment-details';

export {
  areFulfillmentDetailsComplete,
  getFirstIncompleteFulfillmentItemIndex,
  getInitialFulfillmentDetails,
  getOrderFulfillmentIdentifierItems,
  type ShipmentFulfillmentDetails,
  type ShipmentFulfillmentItem,
  shouldPersistFulfillmentDetails,
  updateShipmentFulfillmentDetails,
} from './order-fulfillment-details';
export { buildOrderFulfillmentDetailsForPersistence } from './order-fulfillment-identifiers';

export type ShipmentCompletionMode =
  | 'provider'
  | 'self_fulfillment'
  | 'external_waybill';
export type ShipmentFlowStep = 'details' | 'method' | 'rider';

const KNOWN_PROVIDER_LABELS: Record<string, string> = {
  GIGL: 'GIG Logistics',
  SHIIP: 'Shiip',
  TOPSHIP: 'Topship',
};

export function orderRequiresFulfillment(
  items: OrderItem[] | undefined,
  merchantBusinessType?: string | null
): boolean {
  return (
    getOrderFulfillmentIdentifierItems(items, merchantBusinessType).length > 0
  );
}

export function canUseSelectedShippingProvider(
  order: Pick<
    Order,
    | 'selected_quote_id'
    | 'shipment_id'
    | 'shipping_provider'
    | 'tracking_number'
  >
): boolean {
  return Boolean(
    order.shipping_provider &&
      order.selected_quote_id &&
      !order.tracking_number &&
      !order.shipment_id
  );
}

export function formatShippingProviderName(
  provider: string | null | undefined
): string | null {
  if (!provider) {
    return null;
  }

  const normalized = provider.trim();
  if (!normalized) {
    return null;
  }

  return (
    KNOWN_PROVIDER_LABELS[normalized.toUpperCase()] ??
    normalized
      .toLowerCase()
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  );
}

export function getDispatchPhoneFromOrder(
  order: Pick<Order, 'self_fulfillment_data'>
): string {
  return order.self_fulfillment_data?.dispatchPhone?.trim() ?? '';
}

export function getOrderGiglInitialAddress(order: {
  customer_phone?: string | null;
  shipping_address?:
    | {
        address?: string | null;
        address_line1?: string | null;
        street?: string | null;
        city?: string | null;
        state?: string | null;
        country?: string | null;
        countryCode?: string | null;
        country_code?: string | null;
        postalCode?: string | null;
        postal_code?: string | null;
        phone?: string | null;
        latitude?: number | null;
        longitude?: number | null;
      }
    | string
    | null;
}) {
  const address = order.shipping_address;
  const coordinateAddress =
    typeof address === 'object' && address !== null ? address : undefined;
  const streetAddress =
    typeof address === 'string'
      ? address.trim()
      : [
          coordinateAddress?.address,
          coordinateAddress?.street,
          coordinateAddress?.address_line1,
        ]
          .find((value) => typeof value === 'string' && value.trim())
          ?.trim();
  const city =
    typeof coordinateAddress?.city === 'string'
      ? coordinateAddress.city.trim() || undefined
      : undefined;
  const state =
    typeof coordinateAddress?.state === 'string'
      ? coordinateAddress.state.trim() || undefined
      : undefined;
  const country =
    typeof coordinateAddress?.country === 'string'
      ? coordinateAddress.country.trim() || undefined
      : undefined;
  const rawCountryCode = [
    coordinateAddress?.countryCode,
    coordinateAddress?.country_code,
  ].find(
    (value): value is string =>
      typeof value === 'string' && Boolean(value.trim())
  );
  const countryCode = rawCountryCode?.trim().toUpperCase() || undefined;
  const rawPostalCode = [
    coordinateAddress?.postalCode,
    coordinateAddress?.postal_code,
  ].find(
    (value): value is string =>
      typeof value === 'string' && Boolean(value.trim())
  );
  const postalCode = rawPostalCode?.trim() || undefined;
  const latitude =
    typeof coordinateAddress?.latitude === 'number' &&
    Number.isFinite(coordinateAddress.latitude)
      ? coordinateAddress.latitude
      : undefined;
  const longitude =
    typeof coordinateAddress?.longitude === 'number' &&
    Number.isFinite(coordinateAddress.longitude)
      ? coordinateAddress.longitude
      : undefined;
  const rawRecipientPhone =
    typeof coordinateAddress?.phone === 'string'
      ? coordinateAddress.phone.trim()
      : '';
  const customerPhone =
    typeof order.customer_phone === 'string' ? order.customer_phone.trim() : '';
  const recipientPhone = rawRecipientPhone || customerPhone || undefined;
  return {
    ...(streetAddress ? { address: streetAddress } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(country ? { country } : {}),
    ...(countryCode ? { countryCode } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(recipientPhone ? { phone: recipientPhone } : {}),
    ...(latitude !== undefined && longitude !== undefined
      ? { latitude, longitude }
      : {}),
  };
}
