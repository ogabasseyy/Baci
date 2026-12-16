import { describe, expect, it } from 'vitest';
import { compactOgabasseyPriceTitle } from './compact-ogabassey-price-title';
import { formatOgabasseySerpStartingPrice } from './ogabassey-pdp-serp-price-copy';

function compact(title: string, amount: number, range = false) {
  return compactOgabasseyPriceTitle(
    title,
    formatOgabasseySerpStartingPrice(amount, range, 'NGN'),
    60
  );
}

describe('compact Ogabassey titles', () => {
  it.each([
    [
      'Apple 35W Dual USB-C Power Adapter Price in Nigeria',
      120000,
      false,
      'Apple 35W Dual USB-C Power Adapter in Nigeria – ₦120,000',
    ],
    [
      'Apple AirTag 4 Pack Price in Nigeria – 1st & 2nd Gen',
      155000,
      true,
      'Apple AirTag 4 Pack, 1st & 2nd Gen – From ₦155,000',
    ],
    [
      'LG OLED TV Prices in Nigeria – 55, 65 & 77 Inch — Ogabassey',
      1320000,
      true,
      'LG OLED TV, 55, 65 & 77 Inch – From ₦1,320,000',
    ],
    [
      'HP OMEN Transcend 14-fb1018nia RTX 5070 | D0DE0EA#BH5',
      3180000,
      false,
      'HP OMEN Transcend 14-fb1018nia RTX 5070 D0DE0EA#BH5 ₦3.18M',
    ],
    [
      'Used HP EliteBook x360 1030 G4 Core i7 16GB 512GB',
      520000,
      true,
      'Used HP EliteBook x360 1030 G4 i7 16GB/512GB From ₦520,000',
    ],
    [
      'Used HP Envy x360 14-es1023dx Core 7 150U 16GB 512GB',
      1150000,
      false,
      'Used HP Envy x360 14-es1023dx Core 7 150U 16GB/512GB ₦1.15M',
    ],
    [
      'Used HP Envy x360 16-ac0007nia Core Ultra 7 16GB 512GB',
      1432800,
      false,
      'Used HP Envy x360 16-ac0007nia Ultra 7 16GB/512GB ₦1,432,800',
    ],
  ] as const)('keeps all details for %s', (title, amount, range, expected) => {
    expect(compact(title, amount, range)).toBe(expected);
  });
  it('never rounds a million abbreviation to fit or drops the starting-price qualifier', () => {
    const long = 'HP OMEN Transcend 14-fb1018nia RTX 5070 | D0DE0EA#BH5';
    expect(compact(long, 3180001)).toBeNull();
    expect(compact(long, 3180000, true)).toBeNull();
  });
  it('rejects unusable prices and avoids repeating currency amounts', () => {
    for (const n of [0, -500, Number.POSITIVE_INFINITY, Number.NaN])
      expect(compact('Tablet Price in Nigeria', n)).toBeNull();
    expect(compact('Camera ₦145,000', 145000)).toBeNull();
  });
});
