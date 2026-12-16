import { describe, expect, it } from 'vitest';
import {
  computeAssuranceFeeForItem,
  getAssurancePlanOptionsForItem,
  resolveAssurancePlanByFeePerUnit,
  selectBestFixedAssurancePlan,
} from './plans';

describe('insurance plans', () => {
  it('selects the highest fixed plan strictly cheaper than 5% for devices >= 100k', () => {
    expect(selectBestFixedAssurancePlan(95_000)).toBeNull();
    expect(selectBestFixedAssurancePlan(120_000)?.id).toBe('flexiguard_mini');
    expect(selectBestFixedAssurancePlan(160_000)?.id).toBe('flexiguard_mini');
    expect(selectBestFixedAssurancePlan(200_000)?.id).toBe('flexiguard');
    expect(selectBestFixedAssurancePlan(280_000)?.id).toBe('flexiguard_plus');
    expect(selectBestFixedAssurancePlan(450_000)?.id).toBe('primeprotect');
    expect(selectBestFixedAssurancePlan(600_000)?.id).toBe('primeprotect');
    expect(selectBestFixedAssurancePlan(1_800_000)?.id).toBe(
      'primeprotect_plus'
    );
  });

  it('recommends Full Value 5% when fixed savings are small and Screen Saver on high-value devices', () => {
    const sub100k = getAssurancePlanOptionsForItem({ unitPrice: 80_000 });
    expect(sub100k).toHaveLength(1);
    expect(sub100k[0].planId).toBe('gadget_v2');
    expect(sub100k[0].feePerUnit).toBe(4_000);

    const midTier = getAssurancePlanOptionsForItem({ unitPrice: 200_000 });
    expect(midTier).toHaveLength(2);
    expect(midTier[0].planId).toBe('gadget_v2');
    expect(midTier[0].recommended).toBe(true);
    expect(midTier[1].planId).toBe('flexiguard');

    const flagship = getAssurancePlanOptionsForItem({ unitPrice: 1_800_000 });
    expect(flagship).toHaveLength(2);
    expect(flagship[0].planId).toBe('primeprotect_plus');
    expect(flagship[0].recommended).toBe(true);
    expect(flagship[0].feePerUnit).toBe(30_000);
    expect(flagship[0].savingsVsFullValueNgn).toBe(60_000);
    expect(flagship[1].planId).toBe('gadget_v2');
    expect(flagship[1].feePerUnit).toBe(90_000);
  });

  it('computes fixed or 5% fees quantity-aware and falls back when ineligible', () => {
    expect(
      computeAssuranceFeeForItem({
        unitPrice: 1_800_000,
        quantity: 2,
        planId: 'primeprotect_plus',
      })
    ).toBe(60_000);

    expect(
      computeAssuranceFeeForItem({
        unitPrice: 400_000,
        quantity: 1,
      })
    ).toBe(20_000);

    expect(
      computeAssuranceFeeForItem({
        unitPrice: 80_000,
        quantity: 1,
        planId: 'primeprotect_plus',
      })
    ).toBe(4_000);
  });

  it('resolves fixed plan unambiguously from per-unit stored fee', () => {
    expect(
      resolveAssurancePlanByFeePerUnit({
        assuranceFeePerUnit: 30_000,
        insuredValue: 1_800_000,
      })?.mycoverProductId
    ).toBe('4ee0455d-2ffb-4b3b-8849-935d6269d9ad');

    expect(
      resolveAssurancePlanByFeePerUnit({
        assuranceFeePerUnit: 90_000,
        insuredValue: 1_800_000,
      })
    ).toBeNull();

    // At 600k, 5% equals 30,000, so 30,000 belongs to Gadget V2 rather than PrimeProtect Plus
    expect(
      resolveAssurancePlanByFeePerUnit({
        assuranceFeePerUnit: 30_000,
        insuredValue: 600_000,
      })
    ).toBeNull();
  });
});
