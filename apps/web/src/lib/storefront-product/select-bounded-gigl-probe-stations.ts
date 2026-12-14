import type { UnifiedLocation } from '@/lib/shipping/types';

/**
 * GIGL `/localstations/get` returns top-level regional tariff stations (~37-40
 * across Nigeria; branch-level experience centres live separately under
 * `/servicecentres`). Probing every verified station up to 45 guarantees 100%
 * tariff-zone coverage before claiming a country-level `NG` DefinedRegion, and
 * fails closed (`null`) if a directory ever exceeds the cap rather than
 * extrapolating unprobed tariff zones.
 */
export const MAX_VERIFIED_GIGL_STATIONS = 45;

export const GIGL_NIGERIA_BENCHMARK_DESTINATIONS = [
  { city: 'Lagos', state: 'Lagos' },
  { city: 'Abuja', state: 'Abuja' },
  { city: 'Kano', state: 'Kano' },
  { city: 'Port Harcourt', state: 'Rivers' },
  { city: 'Enugu', state: 'Enugu' },
  { city: 'Maiduguri', state: 'Borno' },
] as const;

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

function normalizeNigerianBenchmarkState(state: string): string {
  const normalized = state
    .trim()
    .toLowerCase()
    .replace(/\s+state$/i, '')
    .trim();
  if (
    normalized === 'fct' ||
    normalized === 'federal capital territory' ||
    normalized.includes('abuja')
  ) {
    return 'abuja';
  }
  return normalized;
}

export function selectBoundedGiglProbeStations(
  stations: readonly { city: string; state: string }[]
): { city: string; state: string }[] | null {
  if (stations.length === 0 || stations.length > MAX_VERIFIED_GIGL_STATIONS) {
    return null;
  }

  for (const benchmark of GIGL_NIGERIA_BENCHMARK_DESTINATIONS) {
    const targetState = normalizeNigerianBenchmarkState(benchmark.state);
    const hasRegion = stations.some(
      (station) =>
        normalizeNigerianBenchmarkState(station.state) === targetState
    );
    if (!hasRegion) {
      return null;
    }
  }

  return [...stations].sort((a, b) =>
    `${a.state}:${a.city}`.localeCompare(`${b.state}:${b.city}`)
  );
}
