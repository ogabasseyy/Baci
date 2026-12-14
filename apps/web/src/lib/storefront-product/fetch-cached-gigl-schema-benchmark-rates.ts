import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import type { ShippingQuote } from '@/lib/shipping/types';

const SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS = 3500;
const VALUE_TIER_STEP_NGN = 100_000;
const MIN_VALUE_TIER_NGN = 50_000;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;

export function bucketWeightKg(weightKg: number | null | undefined): number {
  if (
    typeof weightKg !== 'number' ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0
  ) {
    return 1;
  }
  return Math.min(MAX_SCHEMA_WEIGHT_KG, Math.max(1, Math.ceil(weightKg)));
}

export function bucketItemValueNgn(price: number | null | undefined): number {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return MIN_VALUE_TIER_NGN;
  }
  const ceiled = Math.ceil(price / VALUE_TIER_STEP_NGN) * VALUE_TIER_STEP_NGN;
  return Math.min(MAX_VALUE_TIER_NGN, Math.max(MIN_VALUE_TIER_NGN, ceiled));
}

function selectConservativeDoorQuote(
  quotes: readonly ShippingQuote[]
): ShippingQuote | undefined {
  const doorQuotes = quotes.filter(
    (quote) =>
      !quote.isStationPickup &&
      Number.isFinite(quote.price) &&
      quote.price > 0 &&
      quote.currency.toUpperCase() === 'NGN'
  );
  if (doorQuotes.length === 0) {
    return undefined;
  }

  // Prefer standard door delivery so we do not inflate with express surcharges,
  // but pick the highest standard rate so Google Merchant Listings never sees a
  // schema rate lower than checkout.
  const standardQuotes = doorQuotes.filter(
    (quote) => !/gofaster|express/i.test(quote.serviceTier)
  );
  const pool = standardQuotes.length > 0 ? standardQuotes : doorQuotes;
  return pool.reduce((highest, current) =>
    current.price > highest.price ? current : highest
  );
}

function withQuoteTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error('GIGL schema shipping quote timeout')),
      SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export async function fetchCachedGiglNigeriaBenchmarkRates({
  originCity,
  originState,
  weightBucketKg,
  valueBucketNgn,
}: {
  originCity: string;
  originState: string;
  weightBucketKg: number;
  valueBucketNgn: number;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheLife('days');
  cacheTag('product-schema-shipping', 'gigl-schema-shipping-rates');

  if (!isGiglRuntimeConfigured()) {
    return [];
  }

  const buildRequest = (receiverCity: string, receiverState: string) => ({
    sessionId: `schema-shipping-${receiverCity.toLowerCase()}-${weightBucketKg}kg-${valueBucketNgn}`,
    shipmentType: 'domestic' as const,
    deliveryPreference: 'door' as const,
    sender: {
      name: 'Storefront',
      phone: '08000000000',
      address: `${originCity}, ${originState}`,
      city: originCity,
      state: originState,
      country: 'Nigeria',
      countryCode: 'NG',
    },
    receiver: {
      name: 'Customer',
      phone: '08000000000',
      address: `${receiverCity}, ${receiverState}`,
      city: receiverCity,
      state: receiverState,
      country: 'Nigeria',
      countryCode: 'NG',
    },
    items: [
      {
        name: 'Standard Electronics Parcel',
        quantity: 1,
        weight: weightBucketKg,
        value: valueBucketNgn,
      },
    ],
  });

  const [lagosResult, interstateResult] = await Promise.allSettled([
    withQuoteTimeout(
      shippingService.getProviderQuotes('GIGL', buildRequest('Lagos', 'Lagos'))
    ),
    withQuoteTimeout(
      shippingService.getProviderQuotes('GIGL', buildRequest('Kano', 'Kano'))
    ),
  ]);

  const rates: ProductSchemaShippingRate[] = [];

  if (lagosResult.status === 'fulfilled') {
    const lagosQuote = selectConservativeDoorQuote(lagosResult.value);
    if (lagosQuote) {
      rates.push({
        addressCountry: 'NG',
        addressRegion: 'LA',
        price: lagosQuote.price,
        currency: 'NGN',
        transitDaysMin: lagosQuote.minDays,
        transitDaysMax: lagosQuote.maxDays,
      });
    }
  }

  if (interstateResult.status === 'fulfilled') {
    const nationwideQuote = selectConservativeDoorQuote(interstateResult.value);
    if (nationwideQuote) {
      rates.push({
        addressCountry: 'NG',
        price: nationwideQuote.price,
        currency: 'NGN',
        transitDaysMin: nationwideQuote.minDays,
        transitDaysMax: nationwideQuote.maxDays,
      });
    }
  }

  return rates;
}
