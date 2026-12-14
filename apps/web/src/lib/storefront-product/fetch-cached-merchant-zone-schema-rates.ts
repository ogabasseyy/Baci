import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { computeMerchantRates } from '@/lib/shipping/merchant-rates/compute-rates';
import { getMerchantShippingRatesOrThrow } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { matchShippingZone } from '@/lib/shipping/merchant-rates/match-zone';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import type {
  ComputedMerchantRate,
  MerchantShippingRate,
  StorefrontShippingRatesPayload,
} from '@/lib/shipping/merchant-rates/types';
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

function hasThresholdCrossing(
  zoneRates: readonly MerchantShippingRate[],
  low: number,
  high: number
): boolean {
  if (low >= high) return false;
  for (const rate of zoneRates) {
    for (const bound of [
      rate.minSubtotal,
      rate.maxSubtotal,
      rate.freeOverAmount,
    ]) {
      if (bound !== null && bound > low && bound <= high) {
        return true;
      }
    }
  }
  return false;
}

function selectUniformZoneRate(
  eligibleShipRates: MerchantShippingRate[],
  zoneId: string,
  minSubtotal: number | null,
  maxSubtotal: number | null
): { selected: ComputedMerchantRate; amount: number } | null {
  if (minSubtotal === null || maxSubtotal === null) {
    const unconditional = eligibleShipRates.filter(
      (rate) => rate.conditionType === 'always' && rate.freeOverAmount === null
    );
    const selected = computeMerchantRates(unconditional, {
      zoneId,
      subtotal: 0,
    })[0];
    return selected ? { selected, amount: selected.rate.baseAmount } : null;
  }

  const low = Math.min(minSubtotal, maxSubtotal);
  const high = Math.max(minSubtotal, maxSubtotal);
  const zoneRates = eligibleShipRates.filter((rate) => rate.zoneId === zoneId);
  if (hasThresholdCrossing(zoneRates, low, high)) {
    return null;
  }

  const atLow = computeMerchantRates(eligibleShipRates, {
    zoneId,
    subtotal: low,
  })[0];
  const atHigh = computeMerchantRates(eligibleShipRates, {
    zoneId,
    subtotal: high,
  })[0];
  if (
    !atLow ||
    !atHigh ||
    atLow.rate.id !== atHigh.rate.id ||
    atLow.amount !== atHigh.amount
  ) {
    return null;
  }

  return { selected: atLow, amount: atLow.amount };
}

function buildNonOverlappingCandidates(
  country: string,
  payload: StorefrontShippingRatesPayload,
  activeZoneIds: ReadonlySet<string>,
  hasRestOfWorld: boolean
): CandidateDestination[] {
  const subdivisionCandidates = new Map<string, CandidateDestination>();
  let hasCountryWideCoverage = hasRestOfWorld;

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

  if (subdivisionCandidates.size === 0) {
    return hasCountryWideCoverage ? [{ subdivisionCode: null }] : [];
  }

  if (!hasCountryWideCoverage) {
    return [...subdivisionCandidates.values()];
  }

  const knownSubdivisions = getSubdivisions(country);
  if (knownSubdivisions.length === 0) {
    return [...subdivisionCandidates.values()];
  }

  const merged = new Map<string, CandidateDestination>();
  for (const sub of knownSubdivisions) {
    const regionSuffix = stripCountryPrefix(sub.code, country);
    merged.set(regionSuffix, {
      subdivisionCode: sub.code,
      regionSuffix,
    });
  }
  for (const [regionSuffix, candidate] of subdivisionCandidates) {
    if (!merged.has(regionSuffix)) {
      merged.set(regionSuffix, candidate);
    }
  }
  return [...merged.values()];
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
  const candidates = buildNonOverlappingCandidates(
    country,
    payload,
    activeZoneIds,
    activeZones.some((zone) => zone.isRestOfWorld)
  );
  const resolvedMin = toValidSubtotal(minSubtotal ?? subtotal);
  const resolvedMax = toValidSubtotal(maxSubtotal ?? subtotal);
  const eligibleShipRates = payload.rates.filter(
    (rate) =>
      rate.active &&
      rate.kind === 'ship' &&
      rate.currency.toUpperCase() === currency
  );

  const resolved: ProductSchemaShippingRate[] = [];

  for (const candidate of candidates) {
    const winningZone = matchShippingZone(payload.zones, payload.locations, {
      countryCode: country,
      subdivisionCode: candidate.subdivisionCode,
    });
    if (!winningZone) {
      continue;
    }

    const uniform = selectUniformZoneRate(
      eligibleShipRates,
      winningZone.id,
      resolvedMin,
      resolvedMax
    );
    if (!uniform) {
      continue;
    }

    const { selected, amount } = uniform;
    resolved.push({
      addressCountry: country,
      ...(candidate.regionSuffix
        ? { addressRegion: candidate.regionSuffix }
        : {}),
      price: amount,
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
