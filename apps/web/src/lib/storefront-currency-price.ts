const ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const zeroDecimalCurrencyCache = new Map<string, boolean>();

function isIsoZeroDecimalCurrency(code: string): boolean {
  const cached = zeroDecimalCurrencyCache.get(code);
  if (cached !== undefined) {
    return cached;
  }

  let isZeroDecimal = false;
  try {
    const resolved = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
    }).resolvedOptions();
    isZeroDecimal = resolved.maximumFractionDigits === 0;
  } catch {
    isZeroDecimal = false;
  }

  zeroDecimalCurrencyCache.set(code, isZeroDecimal);
  return isZeroDecimal;
}

export function shouldRoundCurrencyToWholeUnits(
  currency: string | null | undefined
): boolean {
  const normalized = currency?.trim().toUpperCase();
  if (!normalized || !ISO_CURRENCY_CODE_PATTERN.test(normalized)) {
    return false;
  }

  return isIsoZeroDecimalCurrency(normalized);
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
