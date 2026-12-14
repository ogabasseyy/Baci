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

  it('probes 100% of verified GIGL regional tariff stations up to MAX_VERIFIED_GIGL_STATIONS and fails closed above the cap', () => {
    const nationwideStations = dedupeVerifiedGiglStations([
      ...GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest, idx) => ({
        city: dest.city === 'Abuja' ? 'Wuse' : dest.city,
        state:
          dest.state === 'Abuja' ? 'Federal Capital Territory' : dest.state,
        stationId: idx + 1,
      })),
      ...Array.from({ length: 31 }, (_, idx) => ({
        city: `Hub-${idx + 1}`,
        state: `Zone-${String(idx + 1).padStart(2, '0')} State`,
        stationId: idx + 100,
      })),
    ]);

    const probeSet = selectBoundedGiglProbeStations(nationwideStations);
    expect(probeSet).toHaveLength(37);

    const oversizedDirectory = dedupeVerifiedGiglStations([
      ...nationwideStations.map((station, idx) => ({
        ...station,
        stationId: idx + 1,
      })),
      ...Array.from({ length: MAX_VERIFIED_GIGL_STATIONS }, (_, idx) => ({
        city: `Extra-${idx + 1}`,
        state: `Extra-${idx + 1}`,
        stationId: idx + 500,
      })),
    ]);
    expect(selectBoundedGiglProbeStations(oversizedDirectory)).toBeNull();
  });
});
