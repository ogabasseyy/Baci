import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { getMerchantShippingRates } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { matchShippingZone } from '@/lib/shipping/merchant-rates/match-zone';
import type { ShippingProviderCode } from '@/lib/shipping/types';

export interface MerchantZoneSchemaRatesResult {
  rates: ProductSchemaShippingRate[];
  enabledProviderCodes?: ShippingProviderCode[];
}

interface CandidateDestination {
  subdivisionCode: string | null;
  regionSuffix?: string;
}

export async function fetchCachedMerchantZoneSchemaRates({
  merchantId,
  country,
  currency,
}: {
  merchantId: string;
  country: string;
  currency: string;
}): Promise<MerchantZoneSchemaRatesResult> {
  'use cache';
  cacheLife('hours');
  cacheTag('product-schema-shipping', `merchant-shipping-rates-${merchantId}`);

  const payload = await getMerchantShippingRates(
    getPublicSupabaseClient(),
    merchantId
  );
  if (!payload.rates.length || !payload.zones.length) {
    return {
      rates: [],
      enabledProviderCodes: payload.enabledProviderCodes,
    };
  }

  const activeZones = payload.zones.filter((zone) => zone.active);
  if (activeZones.length === 0) {
    return {
      rates: [],
      enabledProviderCodes: payload.enabledProviderCodes,
    };
  }

  const activeZoneIds = new Set(activeZones.map((zone) => zone.id));
  const candidateDestinations = new Map<string, CandidateDestination>();

  for (const loc of payload.locations) {
    if (
      !activeZoneIds.has(loc.zoneId) ||
      loc.countryCode.trim().toUpperCase() !== country
    ) {
      continue;
    }

    const rawSubdivision = loc.subdivisionCode?.trim().toUpperCase() || null;
    const regionSuffix = rawSubdivision
      ? rawSubdivision.replace(new RegExp(`^${country}-`), '')
      : undefined;
    const key = `${country}:${regionSuffix ?? '*'}`;
    if (!candidateDestinations.has(key)) {
      candidateDestinations.set(key, {
        subdivisionCode: rawSubdivision,
        ...(regionSuffix ? { regionSuffix } : {}),
      });
    }
  }

  if (
    activeZones.some((zone) => zone.isRestOfWorld) &&
    !candidateDestinations.has(`${country}:*`)
  ) {
    candidateDestinations.set(`${country}:*`, {
      subdivisionCode: null,
    });
  }

  const resolved: ProductSchemaShippingRate[] = [];

  for (const candidate of candidateDestinations.values()) {
    const winningZone = matchShippingZone(payload.zones, payload.locations, {
      countryCode: country,
      subdivisionCode: candidate.subdivisionCode,
    });
    if (!winningZone) {
      continue;
    }

    const matchingRates = payload.rates
      .filter(
        (rate) =>
          rate.active &&
          rate.zoneId === winningZone.id &&
          rate.kind === 'ship' &&
          rate.conditionType === 'always' &&
          rate.currency.toUpperCase() === currency
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.baseAmount - b.baseAmount);

    const selectedRate = matchingRates[0];
    if (!selectedRate) {
      continue;
    }

    resolved.push({
      addressCountry: country,
      ...(candidate.regionSuffix
        ? { addressRegion: candidate.regionSuffix }
        : {}),
      price: selectedRate.baseAmount,
      currency,
      ...(selectedRate.deliveryMinDays !== null &&
      selectedRate.deliveryMaxDays !== null
        ? {
            transitDaysMin: selectedRate.deliveryMinDays,
            transitDaysMax: selectedRate.deliveryMaxDays,
          }
        : {}),
    });
  }

  return {
    rates: resolved,
    enabledProviderCodes: payload.enabledProviderCodes,
  };
}
