import { describe, expect, it } from 'vitest';
import type { ShippingQuote } from '@/lib/shipping/types';
import {
  aggregateGiglNigeriaBenchmarkRates,
  buildGiglProbeQuoteRequest,
  GIGL_ITEM_VALUE_CEILING_TIERS_NGN,
  GIGL_WEIGHT_CEILING_TIERS_KG,
  resolveCeilingGiglItemValueNgn,
  resolveCeilingGiglWeightKg,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
  selectStandardDoorQuote,
} from './gigl-schema-benchmark-quote-helpers';

function makeQuote(overrides: Partial<ShippingQuote> = {}): ShippingQuote {
  return {
    id: 'q-1',
    provider: 'GIGL',
    serviceTier: 'GoStandard',
    carrierName: 'GIG Logistics',
    displayName: 'GIGL Door',
    estimatedDays: 3,
    minDays: 1,
    maxDays: 3,
    price: 6500,
    currency: 'NGN',
    pickupIncluded: true,
    insuranceIncluded: true,
    isStationPickup: false,
    expiresAt: new Date(),
    ...overrides,
  };
}

describe('gigl-schema-benchmark-quote-helpers', () => {
  it('validates parcel weight and item value ceilings, monotonic tier quantization, and standard-door quote selection', () => {
    expect(resolveExactGiglWeightKg(1)).toBe(1);
    expect(resolveExactGiglWeightKg(30.001)).toBeNull();
    expect(resolveExactGiglItemValueNgn(500_000)).toBe(500_000);
    expect(resolveExactGiglItemValueNgn(5_000_001)).toBeNull();

    expect(GIGL_ITEM_VALUE_CEILING_TIERS_NGN).toEqual([
      50_000, 100_000, 200_000, 350_000, 500_000, 750_000, 1_000_000, 1_500_000,
      2_000_000, 3_000_000, 5_000_000,
    ]);
    expect(GIGL_WEIGHT_CEILING_TIERS_KG).toEqual([0.5, 1, 2, 5, 10, 20, 30]);
    expect(resolveCeilingGiglItemValueNgn(390_500)).toBe(500_000);
    expect(resolveCeilingGiglItemValueNgn(500_000)).toBe(500_000);
    expect(resolveCeilingGiglItemValueNgn(520_000)).toBe(750_000);
    expect(resolveCeilingGiglItemValueNgn(5_000_001)).toBeNull();
    expect(resolveCeilingGiglWeightKg(0.4)).toBe(0.5);
    expect(resolveCeilingGiglWeightKg(1)).toBe(1);
    expect(resolveCeilingGiglWeightKg(30.1)).toBeNull();

    const selected = selectStandardDoorQuote([
      makeQuote({ id: 'pickup', price: 2000, isStationPickup: true }),
      makeQuote({ id: 'express', price: 3000, serviceTier: 'GoFaster' }),
      makeQuote({ id: 'std-high', price: 8200 }),
      makeQuote({ id: 'std-low', price: 6500 }),
    ]);
    expect(selected?.id).toBe('std-low');
  });

  it('aggregates uniform vs divergent national quotes and omits transit bounds when any quote lacks valid integer days', () => {
    expect(
      aggregateGiglNigeriaBenchmarkRates([
        makeQuote({ price: 6500, minDays: 1, maxDays: 3 }),
        makeQuote({ price: 6500, minDays: 1, maxDays: 3 }),
      ])
    ).toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);

    expect(
      aggregateGiglNigeriaBenchmarkRates([
        makeQuote({ price: 2500, minDays: 1, maxDays: 2 }),
        makeQuote({ price: 12_400, minDays: 2, maxDays: 4 }),
        makeQuote({ price: 16_400, minDays: 1, maxDays: 5 }),
      ])
    ).toEqual([
      {
        addressCountry: 'NG',
        price: 16_400,
        rateType: 'upper_bound',
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 5,
      },
    ]);

    expect(
      aggregateGiglNigeriaBenchmarkRates([
        makeQuote({ price: 2500, minDays: 1, maxDays: 3 }),
        makeQuote({ price: 12_400, minDays: undefined, maxDays: undefined }),
      ])
    ).toEqual([
      {
        addressCountry: 'NG',
        price: 12_400,
        rateType: 'upper_bound',
        currency: 'NGN',
      },
    ]);
  });

  it('builds sanitized standard-door GIGL quote requests preserving stationId and GPS coordinates', () => {
    const controller = new AbortController();
    const request = buildGiglProbeQuoteRequest({
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 1,
      itemValueNgn: 500_000,
      destination: {
        city: 'Birnin Kebbi',
        state: 'Kebbi',
        latitude: 12.4539,
        longitude: 4.1975,
      },
      signal: controller.signal,
    });
    expect(request.standardDoorOnly).toBe(true);
    expect(request.sender).toMatchObject({
      name: '',
      phone: '',
      address: '',
      city: 'Ikeja',
      state: 'Lagos',
    });
    expect(request.receiver).toMatchObject({
      city: 'Birnin Kebbi',
      state: 'Kebbi',
      latitude: 12.4539,
      longitude: 4.1975,
    });
  });
});
