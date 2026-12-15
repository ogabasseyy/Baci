import {
  getSubdivisions,
  resolveSubdivisionCode,
} from '@/lib/shipping/merchant-rates/subdivisions';
import {
  normalizeGiglLocation,
  normalizeGiglState,
} from '@/lib/shipping/providers/gigl.location-normalizer';
import type { UnifiedLocation } from '@/lib/shipping/types';

/**
 * GIGL `/localstations/get` returns top-level regional tariff stations (~37-40
 * across Nigeria; branch-level experience centres live separately under
 * `/servicecentres`). Because Google Merchant Center supports
 * `DefinedRegion.addressRegion` only for US/AU/JP (`product-schema-shipping.ts`),
 * a Nigerian (`NG`) `OfferShippingDetails` claim is valid ONLY when:
 * 1. Every one of Nigeria's 37 canonical subdivisions (`getSubdivisions('NG')`:
 *    all 36 states + FCT Abuja) is covered by a verified GIGL station,
 * 2. Every verified GIGL station (`100%` of the directory, up to the generous
 *    `MAX_VERIFIED_GIGL_STATIONS = 120` DoS safety ceiling — never a truncated
 *    subset) quotes the identical standard door tariff and transit window, AND
 * 3. Remote non-station out-of-town addresses with explicit distant GPS
 *    coordinates across all 6 geopolitical zones quote that identical door
 *    tariff (proving `ReceiverLocation` coordinate invariance and non-station
 *    LGA door coverage in GIGL `/price/v3`).
 */
export const MAX_VERIFIED_GIGL_STATIONS = 120;

export interface GiglProbeDestination {
  city: string;
  state: string;
  stationId?: number;
  latitude?: number;
  longitude?: number;
}

export const GIGL_NIGERIA_BENCHMARK_DESTINATIONS = [
  { city: 'Lagos', state: 'Lagos' },
  { city: 'Abuja', state: 'Abuja' },
  { city: 'Kano', state: 'Kano' },
  { city: 'Port Harcourt', state: 'Rivers' },
  { city: 'Enugu', state: 'Enugu' },
  { city: 'Maiduguri', state: 'Borno' },
] as const;

export const GIGL_NIGERIA_NON_STATION_DOOR_PROBES: readonly GiglProbeDestination[] =
  [
    { city: 'Epe', state: 'Lagos', latitude: 6.5841, longitude: 3.9834 },
    { city: 'Gwagwalada', state: 'Abuja', latitude: 8.9431, longitude: 7.0837 },
    { city: 'Wudil', state: 'Kano', latitude: 11.8094, longitude: 8.8442 },
    { city: 'Bonny', state: 'Rivers', latitude: 4.4516, longitude: 7.1707 },
    { city: 'Nsukka', state: 'Enugu', latitude: 6.8567, longitude: 7.3958 },
    { city: 'Biu', state: 'Borno', latitude: 10.6129, longitude: 12.1946 },
  ];

export function dedupeVerifiedGiglStations(
  locations: readonly UnifiedLocation[]
): GiglProbeDestination[] {
  const seen = new Set<string>();
  const stations: GiglProbeDestination[] = [];
  for (const loc of locations) {
    const city = loc.city?.trim();
    const state = loc.state?.trim();
    if (!city || !state) continue;
    const hasStationId =
      typeof loc.stationId === 'number' && Number.isFinite(loc.stationId);
    const key = hasStationId
      ? `station:${loc.stationId}`
      : `loc:${normalizeGiglState(state)}:${normalizeGiglLocation(city)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hasCoords =
      typeof loc.latitude === 'number' &&
      Number.isFinite(loc.latitude) &&
      typeof loc.longitude === 'number' &&
      Number.isFinite(loc.longitude);
    stations.push({
      city,
      state,
      ...(hasStationId ? { stationId: loc.stationId } : {}),
      ...(hasCoords
        ? { latitude: loc.latitude, longitude: loc.longitude }
        : {}),
    });
  }
  return stations;
}

function hasUnresolvableDuplicateStations(
  stations: readonly GiglProbeDestination[]
): boolean {
  const buckets = new Map<string, { count: number; missingId: boolean }>();
  for (const station of stations) {
    const key = `${normalizeGiglState(station.state)}:${normalizeGiglLocation(station.city)}`;
    const hasId =
      typeof station.stationId === 'number' &&
      Number.isFinite(station.stationId);
    const current = buckets.get(key) ?? { count: 0, missingId: false };
    current.count += 1;
    if (!hasId) current.missingId = true;
    buckets.set(key, current);
  }
  for (const bucket of buckets.values()) {
    if (bucket.count > 1 && bucket.missingId) {
      return true;
    }
  }
  return false;
}

function coversAllNigerianSubdivisions(
  stations: readonly GiglProbeDestination[]
): boolean {
  const requiredSubdivisions = getSubdivisions('NG');
  if (stations.length < requiredSubdivisions.length) {
    return false;
  }
  const coveredCodes = new Set<string>();
  for (const station of stations) {
    const code = resolveSubdivisionCode('NG', station.state);
    if (code) {
      coveredCodes.add(code);
    }
  }
  return requiredSubdivisions.every((subdivision) =>
    coveredCodes.has(subdivision.code)
  );
}

export function selectBoundedGiglProbeStations(
  stations: readonly GiglProbeDestination[]
): GiglProbeDestination[] | null {
  if (
    stations.length === 0 ||
    hasUnresolvableDuplicateStations(stations) ||
    !coversAllNigerianSubdivisions(stations)
  ) {
    return null;
  }
  if (stations.length > MAX_VERIFIED_GIGL_STATIONS) {
    console.warn(
      'GIGL station directory exceeded safety cap; failing closed rather than emitting country-level NG shipping from a truncated subset',
      {
        maxVerifiedStations: MAX_VERIFIED_GIGL_STATIONS,
        totalStations: stations.length,
      }
    );
    return null;
  }

  const benchmarkLeads: GiglProbeDestination[] = [];
  const usedIndices = new Set<number>();
  const coveredSubdivisions = new Set<string>();

  for (const benchmark of GIGL_NIGERIA_BENCHMARK_DESTINATIONS) {
    const targetCode = resolveSubdivisionCode('NG', benchmark.state);
    const targetCity = benchmark.city.trim().toLowerCase();
    let matchIndex = stations.findIndex(
      (station, idx) =>
        !usedIndices.has(idx) &&
        resolveSubdivisionCode('NG', station.state) === targetCode &&
        station.city.trim().toLowerCase() === targetCity
    );
    if (matchIndex === -1) {
      matchIndex = stations.findIndex(
        (station, idx) =>
          !usedIndices.has(idx) &&
          resolveSubdivisionCode('NG', station.state) === targetCode
      );
    }
    if (matchIndex === -1) {
      return null;
    }
    usedIndices.add(matchIndex);
    if (targetCode) {
      coveredSubdivisions.add(targetCode);
    }
    const matched = stations[matchIndex];
    if (matched) {
      benchmarkLeads.push(matched);
    }
  }

  const remainingEntries = stations
    .map((station, idx) => ({
      idx,
      station,
      subdivisionCode: resolveSubdivisionCode('NG', station.state),
    }))
    .filter((entry) => !usedIndices.has(entry.idx))
    .sort((a, b) =>
      `${a.station.state}:${a.station.city}`.localeCompare(
        `${b.station.state}:${b.station.city}`
      )
    );

  // Order wave 1 by geopolitical benchmark hubs, then one representative per
  // remaining Nigerian subdivision, then ALL remaining verified secondary
  // stations (zero truncation) plus the 6 remote non-station GPS door probes.
  const subdivisionCoverageStations: GiglProbeDestination[] = [];
  const secondaryStations: GiglProbeDestination[] = [];

  for (const entry of remainingEntries) {
    if (
      entry.subdivisionCode &&
      !coveredSubdivisions.has(entry.subdivisionCode)
    ) {
      coveredSubdivisions.add(entry.subdivisionCode);
      subdivisionCoverageStations.push(entry.station);
    } else {
      secondaryStations.push(entry.station);
    }
  }

  return [
    ...benchmarkLeads,
    ...subdivisionCoverageStations,
    ...secondaryStations,
    ...GIGL_NIGERIA_NON_STATION_DOOR_PROBES,
  ];
}
