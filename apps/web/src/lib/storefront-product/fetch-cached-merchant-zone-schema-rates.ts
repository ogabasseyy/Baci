import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { computeMerchantRates } from '@/lib/shipping/merchant-rates/compute-rates';
import { getMerchantShippingRates } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { matchShippingZone } from '@/lib/shipping/merchant-rates/match-zone';
import type { StorefrontShippingRatesPayload } from '@/lib/shipping/merchant-rates/types';
import type { ShippingProviderCode } from '@/lib/shipping/types';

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

  return await getMerchantShippingRates(getPublicSupabaseClient(), merchantId);
}

export async function fetchCachedMerchantZoneSchemaRates({
  merchantId,
  country,
  currency,
  subtotal,
}: {
  merchantId: string;
  country: string;
  currency: string;
  subtotal?: number | null;
}): Promise<MerchantZoneSchemaRatesResult> {
  const payload = await loadCachedMerchantShippingRatesPayload(merchantId);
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

  const hasKnownSubtotal =
    typeof subtotal === 'number' && Number.isFinite(subtotal) && subtotal >= 0;
  const eligibleShipRates = payload.rates.filter(
    (rate) =>
      rate.active &&
      rate.kind === 'ship' &&
      rate.currency.toUpperCase() === currency &&
      (hasKnownSubtotal || rate.conditionType === 'always')
  );

  const resolved: ProductSchemaShippingRate[] = [];

  for (const candidate of candidateDestinations.values()) {
    const winningZone = matchShippingZone(payload.zones, payload.locations, {
      countryCode: country,
      subdivisionCode: candidate.subdivisionCode,
    });
    if (!winningZone) {
      continue;
    }

    const computedRates = computeMerchantRates(eligibleShipRates, {
      zoneId: winningZone.id,
      subtotal: hasKnownSubtotal ? subtotal : 0,
    });
    const selected = computedRates[0];
    if (!selected) {
      continue;
    }

    const resolvedAmount = hasKnownSubtotal
      ? selected.amount
      : selected.rate.baseAmount;

    resolved.push({
      addressCountry: country,
      ...(candidate.regionSuffix
        ? { addressRegion: candidate.regionSuffix }
        : {}),
      price: resolvedAmount,
      currency,
      ...(selected.rate.deliveryMinDays !== null &&
      selected.rate.deliveryMaxDays !== null
        ? {
            transitDaysMin: selected.rate.deliveryMinDays,
            transitDaysMax: selected.rate.deliveryMaxDays,
          }
        : {}),
    });
  }

  return {
    rates: resolved,
    enabledProviderCodes: payload.enabledProviderCodes,
  };
}
