import { cacheLife, cacheTag } from 'next/cache';
import {
  type ProductSchemaShippingRate,
  supportsGoogleRegionalShippingSchema,
} from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { getMerchantShippingRatesCacheTag } from '@/lib/revalidate-merchant-shipping-rates';
import { getMerchantShippingRatesOrThrow } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { matchShippingZone } from '@/lib/shipping/merchant-rates/match-zone';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import type { StorefrontShippingRatesPayload } from '@/lib/shipping/merchant-rates/types';
import type { ShippingProviderCode } from '@/lib/shipping/types';
import { resolveGoogleRegionalShippingSubdivisionSuffixes } from './google-regional-shipping-subdivisions';
import {
  selectUniformZoneRates,
  type UniformZoneRate,
} from './select-uniform-merchant-zone-rates';

export interface MerchantZoneSchemaRatesResult {
  rates: ProductSchemaShippingRate[];
  enabledProviderCodes?: ShippingProviderCode[];
  hasConfiguredMerchantRates: boolean;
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
  cacheTag(
    'product-schema-shipping',
    `features-${merchantId}`,
    getMerchantShippingRatesCacheTag(merchantId)
  );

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

function rateSignature(entries: readonly UniformZoneRate[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.amount}:${entry.selected.rate.deliveryMinDays ?? 'null'}:${entry.selected.rate.deliveryMaxDays ?? 'null'}`
    )
    .sort()
    .join('|');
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
  const activeZones = payload.zones.filter((zone) => zone.active);
  if (!payload.rates.length || activeZones.length === 0) {
    return {
      rates: [],
      enabledProviderCodes: payload.enabledProviderCodes,
      hasConfiguredMerchantRates: false,
    };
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
  const destinationMatchedZoneIds = new Set<string>();
  const countryLevelZone = matchShippingZone(payload.zones, payload.locations, {
    countryCode: country,
    subdivisionCode: null,
  });
  if (countryLevelZone) {
    destinationMatchedZoneIds.add(countryLevelZone.id);
  }
  for (const candidate of subdivisionCandidates.values()) {
    const subZone = matchShippingZone(payload.zones, payload.locations, {
      countryCode: country,
      subdivisionCode: candidate.subdivisionCode,
    });
    if (subZone) {
      destinationMatchedZoneIds.add(subZone.id);
    }
  }
  const hasConfiguredMerchantRates = eligibleShipRates.some((rate) =>
    destinationMatchedZoneIds.has(rate.zoneId)
  );
  const withRates = (
    rates: ProductSchemaShippingRate[]
  ): MerchantZoneSchemaRatesResult => ({
    rates,
    enabledProviderCodes: payload.enabledProviderCodes,
    hasConfiguredMerchantRates,
  });
  const emptyResult = () => withRates([]);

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
    if (!hasCountryWideCoverage) return emptyResult();
    return withRates(
      resolveDestination(null).map((entry) =>
        toSchemaShippingRate(country, currency, entry)
      )
    );
  }

  if (!hasCountryWideCoverage) {
    if (!supportsGoogleRegionalShippingSchema(country)) {
      const allCountrySubdivisions = getSubdivisions(country);
      if (allCountrySubdivisions.length === 0) return emptyResult();
      let uniformSubdivisionBaseline: UniformZoneRate[] | undefined;
      let uniformSubdivisionSig: string | undefined;
      for (const subdivision of allCountrySubdivisions) {
        const subRates = resolveDestination(subdivision.code);
        if (subRates.length === 0) return emptyResult();
        const sig = rateSignature(subRates);
        if (uniformSubdivisionSig === undefined) {
          uniformSubdivisionBaseline = subRates;
          uniformSubdivisionSig = sig;
        } else if (sig !== uniformSubdivisionSig) {
          return emptyResult();
        }
      }
      if (!uniformSubdivisionBaseline) return emptyResult();
      return withRates(
        uniformSubdivisionBaseline.map((entry) =>
          toSchemaShippingRate(country, currency, entry)
        )
      );
    }
    if (
      !resolveGoogleRegionalShippingSubdivisionSuffixes(
        country,
        subdivisionCandidates.keys()
      )
    ) {
      return emptyResult();
    }
    const regionalRates: ProductSchemaShippingRate[] = [];
    for (const candidate of subdivisionCandidates.values()) {
      for (const entry of resolveDestination(candidate.subdivisionCode)) {
        regionalRates.push(
          toSchemaShippingRate(country, currency, entry, candidate.regionSuffix)
        );
      }
    }
    return withRates(regionalRates);
  }

  // Country-wide + subdivision overrides: non-regional countries require strict
  // uniformity across all destinations. For US/AU/JP, differing overrides expand
  // all subdivisions into explicit non-overlapping `addressRegion` entries.
  const baseline = resolveDestination(null);
  if (baseline.length === 0) return emptyResult();
  const baselineSig = rateSignature(baseline);
  let hasDifferingRegionalOverride = false;

  for (const candidate of subdivisionCandidates.values()) {
    const subUniform = resolveDestination(candidate.subdivisionCode);
    if (subUniform.length === 0) return emptyResult();
    if (rateSignature(subUniform) !== baselineSig) {
      if (!supportsGoogleRegionalShippingSchema(country)) return emptyResult();
      hasDifferingRegionalOverride = true;
    }
  }

  if (hasDifferingRegionalOverride) {
    const regionalSuffixes = resolveGoogleRegionalShippingSubdivisionSuffixes(
      country,
      subdivisionCandidates.keys()
    );
    if (!regionalSuffixes || regionalSuffixes.length === 0) {
      return emptyResult();
    }
    const nonOverlappingRegionalRates: ProductSchemaShippingRate[] = [];
    for (const regionSuffix of regionalSuffixes) {
      const subRates = resolveDestination(`${country}-${regionSuffix}`);
      if (subRates.length === 0) return emptyResult();
      for (const entry of subRates) {
        nonOverlappingRegionalRates.push(
          toSchemaShippingRate(country, currency, entry, regionSuffix)
        );
      }
    }
    return withRates(nonOverlappingRegionalRates);
  }

  return withRates(
    baseline.map((entry) => toSchemaShippingRate(country, currency, entry))
  );
}
