const WHOLE_UNIT_DISPLAY_CURRENCIES = new Set([
  'JPY',
  'KRW',
  'RWF',
  'TZS',
  'UGX',
  'XAF',
  'XOF',
]);

export function shouldRoundCurrencyToWholeUnits(
  currency: string | null | undefined
): boolean {
  const normalized = currency?.trim().toUpperCase();
  return Boolean(normalized && WHOLE_UNIT_DISPLAY_CURRENCIES.has(normalized));
}

export function normalizeSeoCurrencyPrice(
  price: number,
  currency: string | null | undefined
): number {
  if (!Number.isFinite(price)) {
    return price;
  }

  if (!shouldRoundCurrencyToWholeUnits(currency)) {
    const roundedCents = Math.round(price * 100) / 100;
    return Object.is(roundedCents, -0) ? 0 : roundedCents;
  }

  const rounded = Math.round(price);
  return Object.is(rounded, -0) ? 0 : rounded;
}
