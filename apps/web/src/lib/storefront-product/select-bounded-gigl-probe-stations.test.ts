import { describe, expect, it } from 'vitest';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import {
  dedupeVerifiedGiglStations,
  GIGL_HUB_SERVED_NIGERIA_SUBDIVISION_PROBES,
  GIGL_NIGERIA_NON_STATION_DOOR_PROBES,
  MAX_VERIFIED_GIGL_STATIONS,
  selectBoundedGiglProbeStations,
} from './select-bounded-gigl-probe-stations';

describe('selectBoundedGiglProbeStations', () => {
  it('returns null when any Nigerian state or FCT subdivision is missing', () => {
    expect(
      selectBoundedGiglProbeStations([{ city: 'Ikeja', state: 'Lagos' }])
    ).toBeNull();

    const missingOneSubdivision = getSubdivisions('NG')
      .slice(0, -1)
      .map((subdivision, idx) => ({
        city: `${subdivision.name} Central`,
        state: subdivision.name,
        stationId: idx + 1,
      }));
    expect(selectBoundedGiglProbeStations(missingOneSubdivision)).toBeNull();
  });

  it('supplements live GIGL 35-state directory (where Kebbi and Yobe are hub-served) with capital GPS probes so all 37 subdivisions are probed', () => {
    const liveGigl35StateDirectory = getSubdivisions('NG')
      .filter(
        (subdivision) =>
          !(subdivision.code in GIGL_HUB_SERVED_NIGERIA_SUBDIVISION_PROBES)
      )
      .map((subdivision, idx) => ({
        city:
          subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Hub`,
        state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
        stationId: idx + 1,
      }));

    expect(liveGigl35StateDirectory).toHaveLength(35);
    const probes = selectBoundedGiglProbeStations(liveGigl35StateDirectory);
    expect(probes).toHaveLength(
      35 + 2 + GIGL_NIGERIA_NON_STATION_DOOR_PROBES.length
    );
    expect(probes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          city: 'Birnin Kebbi',
          state: 'Kebbi',
          latitude: 12.4539,
          longitude: 4.1975,
        }),
        expect.objectContaining({
          city: 'Damaturu',
          state: 'Yobe',
          latitude: 11.747,
          longitude: 11.9608,
        }),
      ])
    );
  });

  it('probes 100% of verified GIGL regional tariff stations plus remote GPS door probes up to MAX_VERIFIED_GIGL_STATIONS and fails closed above the cap', () => {
    const ngSubdivisions = getSubdivisions('NG');
    const nationwideStations = dedupeVerifiedGiglStations(
      ngSubdivisions.map((subdivision, idx) => ({
        city:
          subdivision.code === 'FC' ? 'Wuse' : `${subdivision.name} Central`,
        state:
          subdivision.code === 'FC'
            ? 'Federal Capital Territory'
            : subdivision.name,
        stationId: idx + 1,
      }))
    );

    const probeSet = selectBoundedGiglProbeStations(nationwideStations);
    expect(probeSet).toHaveLength(
      ngSubdivisions.length + GIGL_NIGERIA_NON_STATION_DOOR_PROBES.length
    );

    const oversizedDirectory = dedupeVerifiedGiglStations([
      ...nationwideStations.map((station, idx) => ({
        ...station,
        stationId: idx + 1,
      })),
      ...Array.from({ length: MAX_VERIFIED_GIGL_STATIONS }, (_, idx) => ({
        city: `Extra-${idx + 1}`,
        state: 'Lagos',
        stationId: idx + 500,
      })),
    ]);
    expect(selectBoundedGiglProbeStations(oversizedDirectory)).toBeNull();
  });

  it('preserves stationId and coordinates for same-city stations and fails closed when duplicate city entries lack stationId', () => {
    const ngSubdivisions = getSubdivisions('NG');
    const baseStations = ngSubdivisions.map((subdivision, idx) => ({
      city:
        subdivision.name === 'Lagos' ? 'Lagos' : `${subdivision.name} Central`,
      state:
        subdivision.code === 'FC'
          ? 'Federal Capital Territory'
          : subdivision.name,
      stationId: idx + 1,
      latitude: 6.5 + idx * 0.01,
      longitude: 3.3 + idx * 0.01,
    }));

    const withSecondLagosStation = dedupeVerifiedGiglStations([
      ...baseStations,
      {
        city: 'Lagos',
        state: 'Lagos',
        stationId: 999,
        latitude: 6.45,
        longitude: 3.42,
      },
    ]);
    const probes = selectBoundedGiglProbeStations(withSecondLagosStation);
    const lagosStationIds = (probes ?? [])
      .filter((probe) => probe.city === 'Lagos' && probe.state === 'Lagos')
      .map((probe) => probe.stationId);
    expect(lagosStationIds).toEqual([expect.any(Number), expect.any(Number)]);
    expect(new Set(lagosStationIds).size).toBe(2);
    expect(lagosStationIds).toContain(999);

    const ambiguousWithoutStationId = [
      ...baseStations,
      { city: 'Lagos', state: 'Lagos' },
    ];
    expect(
      selectBoundedGiglProbeStations(ambiguousWithoutStationId)
    ).toBeNull();
  });

  it('resolves the live 43-station GIGL /localstations/get directory even when StateName is null across stations (e.g. ABA, UMUAHIA, AWKA, ONITSHA, NNEWI, YENAGOA)', () => {
    const liveGigl43StationNames = [
      'ABA',
      'ABAKALIKI',
      'ABEOKUTA',
      'ABUJA',
      'ADO EKITI',
      'AKURE',
      'ASABA',
      'AUCHI',
      'AWKA',
      'BAUCHI',
      'BENIN',
      'CALABAR',
      'DUTSE',
      'ENUGU',
      'GOMBE',
      'GUSAU',
      'IBADAN',
      'IJEBU-ODE',
      'ILORIN',
      'JALINGO',
      'JOS',
      'KADUNA',
      'KANO',
      'KATSINA',
      'LAFIA',
      'LAGOS',
      'LOKOJA',
      'MAIDUGURI',
      'MAKURDI',
      'MINNA',
      'NNEWI',
      'OGBOMOSHO',
      'ONITSHA',
      'OSOGBO',
      'OWERRI',
      'PORT HARCOURT',
      'SOKOTO',
      'UMUAHIA',
      'UYO',
      'WARRI',
      'YENAGOA',
      'YOLA',
      'ZARIA',
    ];
    const stations = dedupeVerifiedGiglStations(
      liveGigl43StationNames.map((stationName, idx) => ({
        city: stationName,
        state: stationName,
        stationId: idx + 1,
        stationName,
      }))
    );

    const probes = selectBoundedGiglProbeStations(stations);
    expect(probes).toHaveLength(
      liveGigl43StationNames.length +
        Object.keys(GIGL_HUB_SERVED_NIGERIA_SUBDIVISION_PROBES).length +
        GIGL_NIGERIA_NON_STATION_DOOR_PROBES.length
    );

    // Fails closed if Abia, Anambra, or Bayelsa stations are absent from the directory
    const withoutBayelsa = stations.filter(
      (station) => station.city !== 'YENAGOA'
    );
    expect(selectBoundedGiglProbeStations(withoutBayelsa)).toBeNull();
  });
});
