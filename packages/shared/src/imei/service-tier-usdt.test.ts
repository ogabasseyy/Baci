import { describe, expect, it } from 'vitest';
import {
  formatImeiUsdtPrice,
  getImeiTierPriceUsdt,
  IMEI_USDT_NGN_RATE,
} from './service-tier-usdt';
import { ALL_IMEI_SERVICE_TIERS, IMEI_SERVICE_TIERS } from './service-tiers';

describe('service-tier-usdt', () => {
  it('converts fixed NGN tier prices to deterministic $0.05-rounded USDT prices', () => {
    expect(IMEI_USDT_NGN_RATE).toBe(1350);
    expect(getImeiTierPriceUsdt(1000)).toBe(0.75);
    expect(getImeiTierPriceUsdt(700)).toBe(0.55);
    expect(getImeiTierPriceUsdt(500)).toBe(0.4);
    expect(getImeiTierPriceUsdt(300)).toBe(0.25);
    expect(getImeiTierPriceUsdt(200)).toBe(0.15);
    expect(getImeiTierPriceUsdt(6700)).toBe(5);
    expect(getImeiTierPriceUsdt(134.99)).toBe(0.1);
    expect(getImeiTierPriceUsdt(135)).toBe(0.1);
    expect(getImeiTierPriceUsdt(135.01)).toBe(0.15);
  });

  it('returns 0 for non-positive or non-finite inputs', () => {
    expect(getImeiTierPriceUsdt(0)).toBe(0);
    expect(getImeiTierPriceUsdt(-100)).toBe(0);
    expect(getImeiTierPriceUsdt(Number.NaN)).toBe(0);
  });

  it('produces positive, profitable $0.05-aligned USDT prices for every IMEI tier', () => {
    for (const tierKey of ALL_IMEI_SERVICE_TIERS) {
      const tier = IMEI_SERVICE_TIERS[tierKey];
      const priceUsdt = getImeiTierPriceUsdt(tier.price);

      expect(priceUsdt).toBeGreaterThan(0);
      expect(priceUsdt * IMEI_USDT_NGN_RATE).toBeGreaterThanOrEqual(tier.price);
      expect(Math.round(priceUsdt * 100) % 5).toBe(0);
      expect(priceUsdt).toBeGreaterThan(tier.costUsd);
    }
  });

  it('formats USDT prices with two decimal places', () => {
    expect(formatImeiUsdtPrice(0.75)).toBe('0.75 USDT');
    expect(formatImeiUsdtPrice(5)).toBe('5.00 USDT');
  });
});
