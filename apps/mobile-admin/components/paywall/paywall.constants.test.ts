import type { PurchasesPackage } from 'react-native-purchases';
import { describe, expect, it } from 'vitest';
import {
  getDefaultPackage,
  getPricedPackages,
  hasPackagePrice,
  PRO_FEATURES,
} from './paywall.constants';

const MONTHLY_PACKAGE_TYPE = 'MONTHLY' as PurchasesPackage['packageType'];
const ANNUAL_PACKAGE_TYPE = 'ANNUAL' as PurchasesPackage['packageType'];
const WEEKLY_PACKAGE_TYPE = 'WEEKLY' as PurchasesPackage['packageType'];

function createPackage(
  identifier: string,
  packageType: PurchasesPackage['packageType'],
  priceString = '$9.99',
  price?: number
): PurchasesPackage {
  return {
    identifier,
    packageType,
    product: {
      price: price ?? (priceString.trim() ? 9.99 : 0),
      priceString,
      title: identifier,
    },
  } as PurchasesPackage;
}

describe('paywall.constants', () => {
  it('keeps a stable pro feature list', () => {
    expect(PRO_FEATURES).toHaveLength(5);
    expect(PRO_FEATURES[0]?.title).toBe('Unlimited Storefronts');
    expect(PRO_FEATURES.at(-1)?.title).toBe('Priority Support');
  });

  it('prefers annual packages when choosing defaults', () => {
    const monthly = createPackage('monthly', MONTHLY_PACKAGE_TYPE);
    const annual = createPackage('annual', ANNUAL_PACKAGE_TYPE);

    expect(getDefaultPackage([monthly, annual])).toBe(annual);
  });

  it('falls back to monthly then first package when annual is absent', () => {
    const monthly = createPackage('monthly', MONTHLY_PACKAGE_TYPE);
    const weekly = createPackage('weekly', WEEKLY_PACKAGE_TYPE);

    expect(getDefaultPackage([monthly, weekly])).toBe(monthly);
    expect(getDefaultPackage([weekly])).toBe(weekly);
    expect(getDefaultPackage([])).toBeNull();
    expect(getDefaultPackage(null)).toBeNull();
    expect(getDefaultPackage(undefined)).toBeNull();
  });

  it('filters out and ignores packages without a StoreKit or Play price string', () => {
    const unpricedAnnual = createPackage('annual', ANNUAL_PACKAGE_TYPE, '   ');
    const pricedMonthly = createPackage(
      'monthly',
      MONTHLY_PACKAGE_TYPE,
      '₦5,000'
    );

    expect(hasPackagePrice(unpricedAnnual)).toBe(false);
    expect(hasPackagePrice(pricedMonthly)).toBe(true);
    expect(getPricedPackages([unpricedAnnual, pricedMonthly])).toEqual([
      pricedMonthly,
    ]);
    expect(getDefaultPackage([unpricedAnnual, pricedMonthly])).toBe(
      pricedMonthly
    );
    expect(getDefaultPackage([unpricedAnnual])).toBeNull();
  });

  it('rejects non-positive and non-finite numeric prices even when priceString is present', () => {
    const zeroPriceAnnual = createPackage(
      'annual',
      ANNUAL_PACKAGE_TYPE,
      '$0.00',
      0
    );
    const negativePriceMonthly = createPackage(
      'monthly',
      MONTHLY_PACKAGE_TYPE,
      '-$1.00',
      -1
    );
    const nanPriceWeekly = createPackage(
      'weekly',
      WEEKLY_PACKAGE_TYPE,
      '$4.99',
      Number.NaN
    );
    const validMonthly = createPackage(
      'monthly-valid',
      MONTHLY_PACKAGE_TYPE,
      '₦5,000',
      5000
    );

    expect(hasPackagePrice(zeroPriceAnnual)).toBe(false);
    expect(hasPackagePrice(negativePriceMonthly)).toBe(false);
    expect(hasPackagePrice(nanPriceWeekly)).toBe(false);
    expect(
      getPricedPackages([
        zeroPriceAnnual,
        negativePriceMonthly,
        nanPriceWeekly,
        validMonthly,
      ])
    ).toEqual([validMonthly]);
    expect(
      getDefaultPackage([zeroPriceAnnual, negativePriceMonthly, nanPriceWeekly])
    ).toBeNull();
  });
});
