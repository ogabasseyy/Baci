import { describe, expect, it } from 'vitest';
import { resolveGiglStationSubdivisionCode } from './resolve-gigl-station-subdivision-code';

const EXPECTED_LIVE_GIGL_STATION_SUBDIVISIONS: ReadonlyArray<
  readonly [stationName: string, subdivisionCode: string]
> = [
  ['ABA', 'NG-AB'],
  ['ABAKALIKI', 'NG-EB'],
  ['ABEOKUTA', 'NG-OG'],
  ['ABUJA', 'NG-FC'],
  ['ADO EKITI', 'NG-EK'],
  ['AKURE', 'NG-ON'],
  ['ASABA', 'NG-DE'],
  ['AUCHI', 'NG-ED'],
  ['AWKA', 'NG-AN'],
  ['BAUCHI', 'NG-BA'],
  ['BENIN', 'NG-ED'],
  ['CALABAR', 'NG-CR'],
  ['DUTSE', 'NG-JI'],
  ['ENUGU', 'NG-EN'],
  ['GOMBE', 'NG-GO'],
  ['GUSAU', 'NG-ZA'],
  ['IBADAN', 'NG-OY'],
  ['IJEBU-ODE', 'NG-OG'],
  ['ILORIN', 'NG-KW'],
  ['JALINGO', 'NG-TA'],
  ['JOS', 'NG-PL'],
  ['KADUNA', 'NG-KD'],
  ['KANO', 'NG-KN'],
  ['KATSINA', 'NG-KT'],
  ['LAFIA', 'NG-NA'],
  ['LAGOS', 'NG-LA'],
  ['LOKOJA', 'NG-KO'],
  ['MAIDUGURI', 'NG-BO'],
  ['MAKURDI', 'NG-BE'],
  ['MINNA', 'NG-NI'],
  ['NNEWI', 'NG-AN'],
  ['OGBOMOSHO', 'NG-OY'],
  ['ONITSHA', 'NG-AN'],
  ['OSOGBO', 'NG-OS'],
  ['OWERRI', 'NG-IM'],
  ['PORT HARCOURT', 'NG-RI'],
  ['SOKOTO', 'NG-SO'],
  ['UMUAHIA', 'NG-AB'],
  ['UYO', 'NG-AK'],
  ['WARRI', 'NG-DE'],
  ['YENAGOA', 'NG-BY'],
  ['YOLA', 'NG-AD'],
  ['ZARIA', 'NG-KD'],
];

describe('resolveGiglStationSubdivisionCode', () => {
  it('resolves all 43 live GIGL regional stations when StateName is null and state falls back to StationName', () => {
    expect(EXPECTED_LIVE_GIGL_STATION_SUBDIVISIONS).toHaveLength(43);

    for (const [
      stationName,
      expectedCode,
    ] of EXPECTED_LIVE_GIGL_STATION_SUBDIVISIONS) {
      expect(
        resolveGiglStationSubdivisionCode({
          city: stationName,
          state: stationName,
          stationName,
        }),
        `Expected ${stationName} to resolve to ${expectedCode}`
      ).toBe(expectedCode);
    }
  });

  it('prefers explicit state names and supports stationName fallback when city differs from StationName', () => {
    expect(
      resolveGiglStationSubdivisionCode({
        city: 'Trans Amadi',
        state: 'Rivers State',
        stationName: 'PORT HARCOURT',
      })
    ).toBe('NG-RI');

    expect(
      resolveGiglStationSubdivisionCode({
        city: 'Aba South',
        state: 'ABA',
        stationName: 'ABA',
      })
    ).toBe('NG-AB');
  });

  it('fails closed when state is a contradictory non-Nigerian state rather than a missing-metadata station fallback', () => {
    expect(
      resolveGiglStationSubdivisionCode({
        city: 'Aba',
        state: 'Greater Accra',
        stationName: 'ABA',
      })
    ).toBeNull();

    expect(
      resolveGiglStationSubdivisionCode({
        city: 'Accra',
        state: 'Accra',
        stationName: 'ACCRA',
      })
    ).toBeNull();

    expect(
      resolveGiglStationSubdivisionCode({
        city: '',
        state: '',
      })
    ).toBeNull();
  });
});
