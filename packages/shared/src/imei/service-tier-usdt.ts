export type ImeiPaymentCurrency = 'NGN' | 'USDT';

/** Fixed NGN/USDT reference rate matching Juicyway's buy-side parity. */
export const IMEI_USDT_NGN_RATE = 1350;

/**
 * Converts a fixed NGN IMEI service tier price into a deterministic USDT price
 * rounded up to the nearest $0.05 increment.
 *
 * Uses exact integer-step arithmetic (`ceil((priceNgn * 2) / 135) * 0.05`) so
 * TypeScript and Postgres `imei_lookup_access` always agree to the cent.
 */
export function getImeiTierPriceUsdt(priceNgn: number): number {
  if (!Number.isFinite(priceNgn) || priceNgn <= 0) {
    return 0;
  }
  const stepsOfFiveCents = Number.isInteger(priceNgn)
    ? Math.floor((priceNgn * 2 + 134) / 135)
    : Math.ceil((priceNgn * 2) / 135);
  return Number((stepsOfFiveCents * 0.05).toFixed(2));
}

export function formatImeiUsdtPrice(amountUsdt: number): string {
  return `${amountUsdt.toFixed(2)} USDT`;
}
