import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import type { ShippingQuote } from '@/lib/shipping/types';
import type { GiglProbeDestination } from './select-bounded-gigl-probe-stations';

const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;

export const GIGL_ITEM_VALUE_CEILING_TIERS_NGN = [
  50_000, 100_000, 200_000, 350_000, 500_000, 750_000, 1_000_000, 1_500_000,
  2_000_000, 3_000_000, 5_000_000,
] as const;

export const GIGL_WEIGHT_CEILING_TIERS_KG = [0.5, 1, 2, 5, 10, 20, 30] as const;

export function resolveExactGiglWeightKg(
  weightKg: number | null | undefined
): number | null {
  if (
    typeof weightKg !== 'number' ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0 ||
    weightKg > MAX_SCHEMA_WEIGHT_KG
  ) {
    return null;
  }
  return Math.round(weightKg * 1000) / 1000;
}

export function resolveExactGiglItemValueNgn(
  price: number | null | undefined
): number | null {
  if (
    typeof price !== 'number' ||
    !Number.isFinite(price) ||
    price <= 0 ||
    price > MAX_VALUE_TIER_NGN
  ) {
    return null;
  }
  return Math.round(price * 100) / 100;
}

export function resolveCeilingGiglWeightKg(
  weightKg: number | null | undefined
): number | null {
  const exact = resolveExactGiglWeightKg(weightKg);
  if (exact === null) return null;
  for (const tier of GIGL_WEIGHT_CEILING_TIERS_KG) {
    if (tier >= exact) return tier;
  }
  return null;
}

export function resolveCeilingGiglItemValueNgn(
  price: number | null | undefined
): number | null {
  const exact = resolveExactGiglItemValueNgn(price);
  if (exact === null) return null;
  for (const tier of GIGL_ITEM_VALUE_CEILING_TIERS_NGN) {
    if (tier >= exact) return tier;
  }
  return null;
}

export function selectStandardDoorQuote(
  quotes: readonly ShippingQuote[]
): ShippingQuote | undefined {
  const standardDoorQuotes = quotes.filter(
    (quote) =>
      !quote.isStationPickup &&
      Number.isFinite(quote.price) &&
      quote.price > 0 &&
      quote.currency.toUpperCase() === 'NGN' &&
      !/gofaster|express/i.test(quote.serviceTier)
  );
  if (standardDoorQuotes.length === 0) return undefined;
  return standardDoorQuotes.reduce((lowest, current) =>
    current.price < lowest.price ? current : lowest
  );
}

function hasValidTransitRange(
  quote: ShippingQuote
): quote is ShippingQuote & { minDays: number; maxDays: number } {
  return (
    typeof quote.minDays === 'number' &&
    typeof quote.maxDays === 'number' &&
    Number.isInteger(quote.minDays) &&
    Number.isInteger(quote.maxDays) &&
    quote.minDays >= 0 &&
    quote.minDays <= quote.maxDays
  );
}

export function buildGiglProbeQuoteRequest({
  originCity,
  originState,
  weightKg,
  itemValueNgn,
  destination,
  signal,
}: {
  originCity: string;
  originState: string;
  weightKg: number;
  itemValueNgn: number;
  destination: GiglProbeDestination;
  signal: AbortSignal;
}) {
  const destKey =
    destination.stationId ??
    destination.city.toLowerCase().replace(/\s+/g, '-');
  return {
    sessionId: `schema-shipping-${destKey}-${weightKg}kg-${itemValueNgn}`,
    shipmentType: 'domestic' as const,
    deliveryPreference: 'door' as const,
    standardDoorOnly: true,
    signal,
    // `/price/v3` transmits only station IDs, coordinates, weight, and value.
    sender: {
      name: '',
      phone: '',
      address: '',
      city: originCity,
      state: originState,
      country: 'Nigeria',
      countryCode: 'NG',
    },
    receiver: {
      name: '',
      phone: '',
      address: '',
      city: destination.city,
      state: destination.state,
      country: 'Nigeria',
      countryCode: 'NG',
      ...(typeof destination.stationId === 'number'
        ? { stationId: destination.stationId }
        : {}),
      ...(typeof destination.latitude === 'number' &&
      typeof destination.longitude === 'number'
        ? { latitude: destination.latitude, longitude: destination.longitude }
        : {}),
    },
    items: [
      {
        name: 'Catalog Item',
        quantity: 1,
        weight: weightKg,
        value: itemValueNgn,
      },
    ],
  };
}

export function aggregateGiglNigeriaBenchmarkRates(
  quotes: readonly ShippingQuote[]
): ProductSchemaShippingRate[] {
  if (quotes.length === 0) return [];
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let minTransitDays = Number.POSITIVE_INFINITY;
  let maxTransitDays = Number.NEGATIVE_INFINITY;
  let allQuotesHaveTransit = true;

  for (const quote of quotes) {
    minPrice = Math.min(minPrice, quote.price);
    maxPrice = Math.max(maxPrice, quote.price);
    if (hasValidTransitRange(quote)) {
      minTransitDays = Math.min(minTransitDays, quote.minDays);
      maxTransitDays = Math.max(maxTransitDays, quote.maxDays);
    } else {
      allQuotesHaveTransit = false;
    }
  }

  if (!Number.isFinite(maxPrice)) return [];

  return [
    {
      addressCountry: 'NG',
      price: maxPrice,
      ...(minPrice < maxPrice ? { rateType: 'upper_bound' as const } : {}),
      currency: 'NGN',
      ...(allQuotesHaveTransit &&
      Number.isFinite(minTransitDays) &&
      Number.isFinite(maxTransitDays)
        ? { transitDaysMin: minTransitDays, transitDaysMax: maxTransitDays }
        : {}),
    },
  ];
}
