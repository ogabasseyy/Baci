import { describe, expect, it } from 'vitest';
import {
  computeAssuranceFeeForItem,
  getAssurancePlanOptionsForItem,
  resolveAssuranceCoverageAmount,
  resolveEligibleAssurancePlanId,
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

  it('validates eligible fixed plan IDs and resolves capped coverage amounts explicitly', () => {
    expect(
      resolveEligibleAssurancePlanId({
        unitPrice: 1_800_000,
        planId: 'primeprotect_plus',
      })
    ).toBe('primeprotect_plus');
    expect(
      resolveEligibleAssurancePlanId({
        unitPrice: 600_000,
        planId: 'primeprotect_plus',
      })
    ).toBeNull();
    expect(
      resolveEligibleAssurancePlanId({
        unitPrice: 1_800_000,
        planId: 'gadget_v2',
      })
    ).toBeNull();

    expect(
      resolveAssuranceCoverageAmount({
        insuredValue: 900_000,
        assurancePlanId: 'primeprotect_plus',
      })
    ).toBe(400_000);
    expect(
      resolveAssuranceCoverageAmount({
        insuredValue: 900_000,
        assurancePlanId: 'gadget_v2',
      })
    ).toBe(900_000);
    expect(
      resolveAssuranceCoverageAmount({
        insuredValue: 610_000,
        assurancePlanId: null,
      })
    ).toBe(610_000);
  });
});
