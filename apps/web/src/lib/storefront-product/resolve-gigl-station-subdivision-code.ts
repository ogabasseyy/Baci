import { NIGERIAN_CITIES_FALLBACK } from '@/app/api/shipping/locations/fallback-locations';
import { resolveSubdivisionCode } from '@/lib/shipping/merchant-rates/subdivisions';
import { normalizeGiglLocation } from '@/lib/shipping/providers/gigl.location-normalizer';

export interface GiglSubdivisionResolvableStation {
  city: string;
  state: string;
  stationName?: string;
}

/**
 * Explicit GIGL `/localstations/get` station-name spelling variants that differ
 * from `NIGERIAN_CITIES_FALLBACK` display labels (`Benin` vs `Benin City`,
 * `Ogbomosho` vs `Ogbomoso`, `Osogbo` vs `Oshogbo`).
 */
const GIGL_STATION_CITY_SUBDIVISION_ALIASES: Readonly<Record<string, string>> =
  {
    benin: 'NG-ED',
    ijebuode: 'NG-OG',
    ogbomosho: 'NG-OY',
    osogbo: 'NG-OS',
  };

function buildUniqueNigerianCitySubdivisionMap(): ReadonlyMap<string, string> {
  const cityToSubdivision = new Map<string, string>();
  const ambiguousCities = new Set<string>();

  const register = (rawCity: string, subdivisionCode: string) => {
    const normalizedCity = normalizeGiglLocation(rawCity);
    if (!normalizedCity || ambiguousCities.has(normalizedCity)) {
      return;
    }
    const existing = cityToSubdivision.get(normalizedCity);
    if (existing && existing !== subdivisionCode) {
      cityToSubdivision.delete(normalizedCity);
      ambiguousCities.add(normalizedCity);
      return;
    }
    cityToSubdivision.set(normalizedCity, subdivisionCode);
  };

  for (const [stateLabel, cities] of Object.entries(NIGERIAN_CITIES_FALLBACK)) {
    const subdivisionCode = resolveSubdivisionCode('NG', stateLabel);
    if (!subdivisionCode) {
      continue;
    }
    for (const city of cities) {
      register(city, subdivisionCode);
    }
  }

  for (const [alias, subdivisionCode] of Object.entries(
    GIGL_STATION_CITY_SUBDIVISION_ALIASES
  )) {
    register(alias, subdivisionCode);
  }

  return cityToSubdivision;
}

const UNIQUE_NIGERIAN_CITY_TO_SUBDIVISION_CODE =
  buildUniqueNigerianCitySubdivisionMap();

/**
 * Resolves a GIGL station's canonical Nigerian ISO 3166-2 subdivision code
 * (`NG-*`). Live GIGL `/localstations/get` omits `StateName`/`State` (`null`) on
 * several regional stations (e.g. `ABA`, `UMUAHIA`, `AWKA`, `ONITSHA`, `NNEWI`,
 * `YENAGOA`), causing `GiglStationsService.getLocations()` to fall back to
 * `state = station.StationName`. When `station.state` does not directly resolve
 * as a state name, we infer the subdivision from the Nigerian city map ONLY
 * when `station.state` matches `station.city` or `station.stationName` (missing
 * provider state metadata, never a contradictory foreign/other state label).
 */
export function resolveGiglStationSubdivisionCode(
  station: GiglSubdivisionResolvableStation
): string | null {
  const directSubdivisionCode = resolveSubdivisionCode('NG', station.state);
  if (directSubdivisionCode) {
    return directSubdivisionCode;
  }

  const normalizedState = normalizeGiglLocation(station.state);
  if (!normalizedState) {
    return null;
  }

  const normalizedCity = normalizeGiglLocation(station.city);
  const normalizedStationName = station.stationName
    ? normalizeGiglLocation(station.stationName)
    : '';

  if (
    normalizedState !== normalizedCity &&
    normalizedState !== normalizedStationName
  ) {
    return null;
  }

  return (
    UNIQUE_NIGERIAN_CITY_TO_SUBDIVISION_CODE.get(normalizedCity) ??
    (normalizedStationName
      ? UNIQUE_NIGERIAN_CITY_TO_SUBDIVISION_CODE.get(normalizedStationName)
      : undefined) ??
    null
  );
}
