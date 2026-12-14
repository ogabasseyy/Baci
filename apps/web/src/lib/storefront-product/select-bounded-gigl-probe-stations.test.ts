import { describe, expect, it } from 'vitest';
import {
  dedupeVerifiedGiglStations,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  MAX_VERIFIED_GIGL_STATIONS,
  selectBoundedGiglProbeStations,
} from './select-bounded-gigl-probe-stations';

describe('selectBoundedGiglProbeStations', () => {
  it('returns null when any of the six Nigerian geopolitical benchmark regions is missing', () => {
    expect(
      selectBoundedGiglProbeStations([{ city: 'Ikeja', state: 'Lagos' }])
    ).toBeNull();
  });

  it('selects one verified station per benchmark region plus at most two boundary stations on large directories', () => {
    const stations = dedupeVerifiedGiglStations([
      ...GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest, idx) => ({
        city: dest.city === 'Abuja' ? 'Wuse' : dest.city,
        state:
          dest.state === 'Abuja' ? 'Federal Capital Territory' : dest.state,
        stationId: idx + 1,
      })),
      ...Array.from({ length: 30 }, (_, idx) => ({
        city: `Hub-${idx + 1}`,
        state: `Zone-${String(idx + 1).padStart(2, '0')} State`,
        stationId: idx + 100,
      })),
    ]);

    const probeSet = selectBoundedGiglProbeStations(stations);
    expect(probeSet).not.toBeNull();
    expect(probeSet?.length).toBe(MAX_VERIFIED_GIGL_STATIONS);
  });
});
