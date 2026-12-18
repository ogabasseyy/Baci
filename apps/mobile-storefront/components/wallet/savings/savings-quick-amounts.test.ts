import { describe, expect, it } from '@jest/globals';
import {
  getInclusiveSavingsDays,
  getQuickSavingsAmounts,
  getSantaTargetAmount,
} from './savings-quick-amounts';

describe('savings-quick-amounts', () => {
  it('computes the exact Santa challenge Naira target', () => {
    expect(getSantaTargetAmount(1_370_000, 80)).toBe(1_096_000);
    expect(getSantaTargetAmount(250_000, 90)).toBe(225_000);
    expect(getSantaTargetAmount(250_000, undefined)).toBeNull();
    expect(getSantaTargetAmount(0, 80)).toBeNull();
  });

  it('counts inclusive calendar days between start and maturity dates', () => {
    expect(getInclusiveSavingsDays('2026-12-11', '2026-12-25')).toBe(15);
    expect(getInclusiveSavingsDays('2026-12-25', '2026-12-25')).toBe(1);
    expect(getInclusiveSavingsDays('2026-12-26', '2026-12-25')).toBeNull();
    expect(getInclusiveSavingsDays('invalid', '2026-12-25')).toBeNull();
  });

  it('returns Santa lump-sum chips for the 80% target and full price', () => {
    const chips = getQuickSavingsAmounts({
      lumpSum: true,
      maturityDate: '2026-12-25',
      santaTargetPercent: 80,
      startDate: '2026-12-11',
      targetValue: 1_370_000,
    });
    expect(chips.map((c) => c.amount)).toEqual([1_096_000, 1_370_000]);
    expect(chips[0]?.label).toBe('80% target');
    expect(chips[1]?.label).toBe('Full price');
  });

  it('returns Santa daily pace chip plus sensible daily presets', () => {
    const chips = getQuickSavingsAmounts({
      lumpSum: false,
      maturityDate: '2026-12-25',
      santaTargetPercent: 80,
      startDate: '2026-12-11',
      targetValue: 1_370_000,
    });
    // 1,096,000 / 15 = 73,066.67 -> rounded up to nearest 100 = 73,100
    expect(chips[0]?.amount).toBe(73_100);
    expect(chips[0]?.subtitle).toBe('Hits 80%');
    expect(chips.length).toBe(3);
  });

  it('returns 50% and full price chips for regular lump-sum plans', () => {
    const chips = getQuickSavingsAmounts({
      lumpSum: true,
      maturityDate: '2027-03-17',
      startDate: '2026-12-11',
      targetValue: 250_000,
    });
    expect(chips.map((c) => c.amount)).toEqual([125_000, 250_000]);
  });

  it('never rounds a chip above a fractional target price', () => {
    const fractionalTarget = 250_000.5;
    const lumpSumChips = getQuickSavingsAmounts({
      lumpSum: true,
      maturityDate: '2026-12-25',
      santaTargetPercent: 80,
      startDate: '2026-12-11',
      targetValue: fractionalTarget,
    });
    expect(lumpSumChips.length).toBeGreaterThan(0);
    for (const chip of lumpSumChips) {
      expect(Number.isInteger(chip.amount)).toBe(true);
      expect(chip.amount).toBeLessThanOrEqual(fractionalTarget);
    }

    const regularFractionalChips = getQuickSavingsAmounts({
      lumpSum: true,
      maturityDate: '2027-03-17',
      startDate: '2026-12-11',
      targetValue: fractionalTarget,
    });
    expect(regularFractionalChips.map((c) => c.amount)).toEqual([125_000]);
    for (const chip of regularFractionalChips) {
      expect(chip.amount).toBeLessThanOrEqual(fractionalTarget);
    }
  });
});
