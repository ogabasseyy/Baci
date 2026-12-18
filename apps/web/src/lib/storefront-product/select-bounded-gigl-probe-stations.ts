import {
  getSubdivisions,
  resolveSubdivisionCode,
} from '@/lib/shipping/merchant-rates/subdivisions';
import {
  normalizeGiglLocation,
  normalizeGiglState,
} from '@/lib/shipping/providers/gigl.location-normalizer';
import type { UnifiedLocation } from '@/lib/shipping/types';
import { resolveGiglStationSubdivisionCode } from './resolve-gigl-station-subdivision-code';

/**
 * GIGL `/localstations/get` returns top-level regional tariff stations (~43
 * across Nigeria; branch-level experience centres live separately under
 * `/servicecentres`). Because Google Merchant Center supports
 * `DefinedRegion.addressRegion` only for US/AU/JP (`product-schema-shipping.ts`),
 * a Nigerian (`NG`) `OfferShippingDetails` upper-bound claim is valid ONLY when:
 * 1. All 35 station-bearing Nigerian subdivisions are directly present in
 *    `/localstations/get`, and the 2 hub-served subdivisions without a dedicated
 *    `/localstations/get` row (`NG-KE` Kebbi via Sokoto, `NG-YO` Yobe via Gombe)
 *    are probed via explicit state-capital GPS coordinates so 100% of Nigeria's
 *    37 canonical subdivisions (`getSubdivisions('NG')`) are live-quoted,
 * 2. Every verified GIGL station (`100%` of the directory, up to the
 *    `MAX_VERIFIED_GIGL_STATIONS = 120` DoS safety ceiling — never truncated)
 *    returns a valid standard door quote, AND
 * 3. Remote non-station out-of-town addresses with explicit distant GPS
 *    coordinates across all 6 geopolitical zones return valid standard door
 *    quotes (capturing last-mile LGA distance surcharges in GIGL `/price/v3`).
 */
export const MAX_VERIFIED_GIGL_STATIONS = 120;

export interface GiglProbeDestination {
  city: string;
  state: string;
  stationId?: number;
  stationName?: string;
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

/**
 * Nigerian subdivisions that GIGL serves from neighboring regional stations via
 * nearest-station GPS resolution rather than a standalone `/localstations/get`
 * row (Birnin Kebbi -> Sokoto StationId 49; Damaturu -> Gombe StationId 368).
 */
export const GIGL_HUB_SERVED_NIGERIA_SUBDIVISION_PROBES: Readonly<
  Record<string, GiglProbeDestination>
> = {
  'NG-KE': {
    city: 'Birnin Kebbi',
    state: 'Kebbi',
    latitude: 12.4539,
    longitude: 4.1975,
  },
  'NG-YO': {
    city: 'Damaturu',
    state: 'Yobe',
    latitude: 11.747,
    longitude: 11.9608,
  },
};

export function dedupeVerifiedGiglStations(
  locations: readonly UnifiedLocation[]
): GiglProbeDestination[] {
  const seen = new Set<string>();
  const stations: GiglProbeDestination[] = [];
  for (const loc of locations) {
    const city = loc.city?.trim();
    const state = loc.state?.trim();
    const stationName = loc.stationName?.trim();
    if (!city || !state) continue;
    const hasStationId =
      typeof loc.stationId === 'number' && Number.isFinite(loc.stationId);
    const stateKey =
      resolveGiglStationSubdivisionCode({ city, state, stationName }) ??
      normalizeGiglState(state);
    const key = hasStationId
      ? `station:${loc.stationId}`
      : `loc:${stateKey}:${normalizeGiglLocation(city)}`;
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
      ...(stationName ? { stationName } : {}),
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
    const stateKey =
      resolveGiglStationSubdivisionCode(station) ??
      normalizeGiglState(station.state);
    const key = `${stateKey}:${normalizeGiglLocation(station.city)}`;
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

function resolveSupplementalSubdivisionProbes(
  stations: readonly GiglProbeDestination[]
): GiglProbeDestination[] | null {
  const requiredSubdivisions = getSubdivisions('NG');
  const coveredCodes = new Set<string>();
  for (const station of stations) {
    const code = resolveGiglStationSubdivisionCode(station);
    if (code) {
      coveredCodes.add(code);
    }
  }

  const supplementalProbes: GiglProbeDestination[] = [];
  for (const subdivision of requiredSubdivisions) {
    if (coveredCodes.has(subdivision.code)) {
      continue;
    }
    const hubServedProbe =
      GIGL_HUB_SERVED_NIGERIA_SUBDIVISION_PROBES[subdivision.code];
    if (!hubServedProbe) {
      return null;
    }
    supplementalProbes.push(hubServedProbe);
  }
  return supplementalProbes;
}

export function selectBoundedGiglProbeStations(
  stations: readonly GiglProbeDestination[]
): GiglProbeDestination[] | null {
  if (stations.length === 0 || hasUnresolvableDuplicateStations(stations)) {
    return null;
  }
  const supplementalSubdivisionProbes =
    resolveSupplementalSubdivisionProbes(stations);
  if (!supplementalSubdivisionProbes) {
    return null;
  }
  const totalStationAndSubdivisionProbes =
    stations.length + supplementalSubdivisionProbes.length;
  if (totalStationAndSubdivisionProbes > MAX_VERIFIED_GIGL_STATIONS) {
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
    const targetCity = normalizeGiglLocation(benchmark.city);
    let matchIndex = stations.findIndex(
      (station, idx) =>
        !usedIndices.has(idx) &&
        resolveGiglStationSubdivisionCode(station) === targetCode &&
        normalizeGiglLocation(station.city) === targetCity
    );
    if (matchIndex === -1) {
      matchIndex = stations.findIndex(
        (station, idx) =>
          !usedIndices.has(idx) &&
          resolveGiglStationSubdivisionCode(station) === targetCode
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
      subdivisionCode: resolveGiglStationSubdivisionCode(station),
    }))
    .filter((entry) => !usedIndices.has(entry.idx))
    .sort((a, b) =>
      `${a.station.state}:${a.station.city}`.localeCompare(
        `${b.station.state}:${b.station.city}`
      )
    );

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
    ...supplementalSubdivisionProbes,
    ...secondaryStations,
    ...GIGL_NIGERIA_NON_STATION_DOOR_PROBES,
  ];
}
