import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveQuoteCatalogItems } from '@/lib/shipping/resolve-quote-catalog-items';
import type {
  QuoteRequest,
  ShipmentItem,
  ShippingAddress,
} from '@/lib/shipping/types';

export interface StorefrontQuoteRequestInput {
  deliveryPreference?: 'door' | 'pickup_station';
  items: ShipmentItem[];
  merchant_rates_only?: boolean;
  receiver: Omit<ShippingAddress, 'phone'> & { phone?: string };
  shipmentType: 'domestic' | 'international';
}

/**
 * Hydrate catalog item dimensions/weights/HS codes for carrier quotes and build
 * the normalized `QuoteRequest` payload sent to quote providers and persisted.
 */
export async function buildStorefrontQuoteRequest({
  data,
  merchantId,
  quoteSession,
  sender,
  supabase,
}: {
  data: StorefrontQuoteRequestInput;
  merchantId?: string;
  quoteSession: string;
  sender: ShippingAddress;
  supabase: SupabaseClient;
}): Promise<QuoteRequest> {
  const items =
    !data.merchant_rates_only && merchantId
      ? await resolveQuoteCatalogItems(supabase, merchantId, data.items)
      : data.items;

  return {
    merchantId,
    sender,
    receiver: {
      ...data.receiver,
      phone: data.receiver.phone || '',
      country: data.receiver.country,
      countryCode: data.receiver.countryCode,
    },
    items,
    sessionId: quoteSession,
    shipmentType: data.shipmentType,
    deliveryPreference: data.deliveryPreference,
  };
}
