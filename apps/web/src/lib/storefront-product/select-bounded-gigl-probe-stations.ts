import {
  getSubdivisions,
  resolveSubdivisionCode,
} from '@/lib/shipping/merchant-rates/subdivisions';
import type { UnifiedLocation } from '@/lib/shipping/types';

/**
 * GIGL `/localstations/get` returns top-level regional tariff stations (~37-40
 * across Nigeria; branch-level experience centres live separately under
 * `/servicecentres`). Because Google Merchant Center supports
 * `DefinedRegion.addressRegion` only for US/AU/JP (`product-schema-shipping.ts`),
 * a Nigerian (`NG`) `OfferShippingDetails` claim is valid ONLY when:
 * 1. Every one of Nigeria's 37 canonical subdivisions (`getSubdivisions('NG')`:
 *    all 36 states + FCT Abuja) is covered by a verified GIGL station,
 * 2. Every verified GIGL station (`<= 45`) quotes the identical standard door
 *    tariff and transit window, AND
 * 3. Remote non-station out-of-town addresses with explicit distant GPS
 *    coordinates across all 6 geopolitical zones quote that identical door
 *    tariff (proving `ReceiverLocation` coordinate invariance and non-station
 *    LGA door coverage in GIGL `/price/v3`).
 */
export const MAX_VERIFIED_GIGL_STATIONS = 45;

export interface GiglProbeDestination {
  city: string;
  state: string;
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
): { city: string; state: string }[] {
  const seen = new Set<string>();
  const stations: { city: string; state: string }[] = [];
  for (const loc of locations) {
    const city = loc.city?.trim();
    const state = loc.state?.trim();
    if (!city || !state) continue;
    const key =
      loc.stationId !== undefined && loc.stationId !== null
        ? `station:${loc.stationId}`
        : `loc:${state.toLowerCase()}:${city.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    stations.push({ city, state });
  }
  return stations;
}

function coversAllNigerianSubdivisions(
  stations: readonly { city: string; state: string }[]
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
  stations: readonly { city: string; state: string }[]
): GiglProbeDestination[] | null {
  if (stations.length === 0 || !coversAllNigerianSubdivisions(stations)) {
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

  // Guarantee one representative station for every uncovered Nigerian subdivision
  // first, then fill up to MAX_VERIFIED_GIGL_STATIONS (45) total stations.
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

  const maxSecondary = Math.max(
    0,
    MAX_VERIFIED_GIGL_STATIONS -
      benchmarkLeads.length -
      subdivisionCoverageStations.length
  );
  const selectedStations = [
    ...benchmarkLeads,
    ...subdivisionCoverageStations,
    ...secondaryStations.slice(0, maxSecondary),
  ];

  if (stations.length > MAX_VERIFIED_GIGL_STATIONS) {
    console.warn(
      'GIGL station directory exceeded 45 entries; probing bounded 37-subdivision covering subset',
      {
        selectedStations: selectedStations.length,
        totalStations: stations.length,
      }
    );
  }

  return [...selectedStations, ...GIGL_NIGERIA_NON_STATION_DOOR_PROBES];
}
