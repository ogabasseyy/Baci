import { cacheLife, cacheTag } from 'next/cache';
import {
  type ProductSchemaShippingRate,
  supportsGoogleRegionalShippingSchema,
} from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { getMerchantShippingRatesOrThrow } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { matchShippingZone } from '@/lib/shipping/merchant-rates/match-zone';
import type { StorefrontShippingRatesPayload } from '@/lib/shipping/merchant-rates/types';
import type { ShippingProviderCode } from '@/lib/shipping/types';
import {
  selectUniformZoneRates,
  type UniformZoneRate,
} from './select-uniform-merchant-zone-rates';

export interface MerchantZoneSchemaRatesResult {
  rates: ProductSchemaShippingRate[];
  enabledProviderCodes?: ShippingProviderCode[];
}

interface CandidateDestination {
  subdivisionCode: string | null;
  regionSuffix?: string;
}

async function loadCachedMerchantShippingRatesPayload(
  merchantId: string
): Promise<StorefrontShippingRatesPayload> {
  'use cache';
  cacheLife('hours');
  cacheTag('product-schema-shipping', `merchant-shipping-rates-${merchantId}`);

  return await getMerchantShippingRatesOrThrow(
    getPublicSupabaseClient(),
    merchantId
  );
}

function stripCountryPrefix(subdivisionCode: string, country: string): string {
  const prefix = `${country}-`;
  return subdivisionCode.startsWith(prefix)
    ? subdivisionCode.slice(prefix.length)
    : subdivisionCode;
}

function toValidSubtotal(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function toSchemaShippingRate(
  country: string,
  currency: string,
  entry: UniformZoneRate,
  regionSuffix?: string
): ProductSchemaShippingRate {
  const { selected, amount } = entry;
  return {
    addressCountry: country,
    ...(regionSuffix ? { addressRegion: regionSuffix } : {}),
    price: amount,
    currency,
    ...(selected.rate.deliveryMinDays !== null &&
    selected.rate.deliveryMaxDays !== null
      ? {
          transitDaysMin: selected.rate.deliveryMinDays,
          transitDaysMax: selected.rate.deliveryMaxDays,
        }
      : {}),
  };
}

export async function fetchCachedMerchantZoneSchemaRates({
  merchantId,
  country,
  currency,
  subtotal,
  minSubtotal,
  maxSubtotal,
}: {
  merchantId: string;
  country: string;
  currency: string;
  subtotal?: number | null;
  minSubtotal?: number | null;
  maxSubtotal?: number | null;
}): Promise<MerchantZoneSchemaRatesResult> {
  const payload = await loadCachedMerchantShippingRatesPayload(merchantId);
  if (!payload.rates.length || !payload.zones.length) {
    return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
  }

  const activeZones = payload.zones.filter((zone) => zone.active);
  if (activeZones.length === 0) {
    return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
  }

  const activeZoneIds = new Set(activeZones.map((zone) => zone.id));
  const subdivisionCandidates = new Map<string, CandidateDestination>();
  let hasCountryWideCoverage = activeZones.some((zone) => zone.isRestOfWorld);

  for (const loc of payload.locations) {
    if (
      !activeZoneIds.has(loc.zoneId) ||
      loc.countryCode.trim().toUpperCase() !== country
    ) {
      continue;
    }
    const rawSubdivision = loc.subdivisionCode?.trim().toUpperCase() || null;
    if (!rawSubdivision) {
      hasCountryWideCoverage = true;
      continue;
    }
    const regionSuffix = stripCountryPrefix(rawSubdivision, country);
    if (!subdivisionCandidates.has(regionSuffix)) {
      subdivisionCandidates.set(regionSuffix, {
        subdivisionCode: rawSubdivision,
        regionSuffix,
      });
    }
  }

  const resolvedMin = toValidSubtotal(minSubtotal ?? subtotal);
  const resolvedMax = toValidSubtotal(maxSubtotal ?? subtotal);
  const eligibleShipRates = payload.rates.filter(
    (rate) =>
      rate.active &&
      rate.kind === 'ship' &&
      rate.currency.toUpperCase() === currency
  );

  const resolveDestination = (subdivisionCode: string | null) => {
    const winningZone = matchShippingZone(payload.zones, payload.locations, {
      countryCode: country,
      subdivisionCode,
    });
    if (!winningZone) return [];
    return selectUniformZoneRates(
      eligibleShipRates,
      winningZone.id,
      resolvedMin,
      resolvedMax
    );
  };

  if (subdivisionCandidates.size === 0) {
    if (!hasCountryWideCoverage) {
      return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
    }
    return {
      rates: resolveDestination(null).map((entry) =>
        toSchemaShippingRate(country, currency, entry)
      ),
      enabledProviderCodes: payload.enabledProviderCodes,
    };
  }

  if (!hasCountryWideCoverage) {
    if (!supportsGoogleRegionalShippingSchema(country)) {
      return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
    }
    const regionalRates: ProductSchemaShippingRate[] = [];
    for (const candidate of subdivisionCandidates.values()) {
      for (const entry of resolveDestination(candidate.subdivisionCode)) {
        regionalRates.push(
          toSchemaShippingRate(country, currency, entry, candidate.regionSuffix)
        );
      }
    }
    return {
      rates: regionalRates,
      enabledProviderCodes: payload.enabledProviderCodes,
    };
  }

  const allDestinations: Array<string | null> = [
    null,
    ...[...subdivisionCandidates.values()].map((c) => c.subdivisionCode),
  ];
  const cheapestPerDestination: UniformZoneRate[] = [];
  for (const subdivisionCode of allDestinations) {
    const uniform = resolveDestination(subdivisionCode);
    if (uniform.length === 0) {
      return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
    }
    cheapestPerDestination.push(
      uniform.reduce((lowest, cur) =>
        cur.amount < lowest.amount ? cur : lowest
      )
    );
  }

  const allExplicitDays = cheapestPerDestination.every(
    (entry) =>
      entry.selected.rate.deliveryMinDays !== null &&
      entry.selected.rate.deliveryMaxDays !== null
  );
  const noneExplicitDays = cheapestPerDestination.every(
    (entry) =>
      entry.selected.rate.deliveryMinDays === null &&
      entry.selected.rate.deliveryMaxDays === null
  );
  if (!allExplicitDays && !noneExplicitDays) {
    return { rates: [], enabledProviderCodes: payload.enabledProviderCodes };
  }

  return {
    rates: [
      {
        addressCountry: country,
        price: Math.max(...cheapestPerDestination.map((entry) => entry.amount)),
        currency,
        ...(allExplicitDays
          ? {
              transitDaysMin: Math.min(
                ...cheapestPerDestination.map(
                  (entry) => entry.selected.rate.deliveryMinDays as number
                )
              ),
              transitDaysMax: Math.max(
                ...cheapestPerDestination.map(
                  (entry) => entry.selected.rate.deliveryMaxDays as number
                )
              ),
            }
          : {}),
      },
    ],
    enabledProviderCodes: payload.enabledProviderCodes,
  };
}
