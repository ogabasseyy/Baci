const ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const DEFAULT_CURRENCY_FRACTION_DIGITS = 2;
const currencyFractionDigitsCache = new Map<string, number>();

function resolveIsoCurrencyFractionDigits(code: string): number {
  const cached = currencyFractionDigitsCache.get(code);
  if (cached !== undefined) {
    return cached;
  }

  let fractionDigits = DEFAULT_CURRENCY_FRACTION_DIGITS;
  try {
    const resolved = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
    }).resolvedOptions();
    if (
      typeof resolved.maximumFractionDigits === 'number' &&
      Number.isInteger(resolved.maximumFractionDigits) &&
      resolved.maximumFractionDigits >= 0
    ) {
      fractionDigits = resolved.maximumFractionDigits;
    }
  } catch {
    fractionDigits = DEFAULT_CURRENCY_FRACTION_DIGITS;
  }

  currencyFractionDigitsCache.set(code, fractionDigits);
  return fractionDigits;
}

export function getCurrencyFractionDigits(
  currency: string | null | undefined
): number {
  const normalized = currency?.trim().toUpperCase();
  if (!normalized || !ISO_CURRENCY_CODE_PATTERN.test(normalized)) {
    return DEFAULT_CURRENCY_FRACTION_DIGITS;
  }

  return resolveIsoCurrencyFractionDigits(normalized);
}

export function shouldRoundCurrencyToWholeUnits(
  currency: string | null | undefined
): boolean {
  return getCurrencyFractionDigits(currency) === 0;
}

export function normalizeSeoCurrencyPrice(
  price: number,
  currency: string | null | undefined
): number {
  if (!Number.isFinite(price)) {
    return price;
  }

  const fractionDigits = getCurrencyFractionDigits(currency);
  if (fractionDigits === 0) {
    const rounded = Math.round(price);
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  const factor = 10 ** fractionDigits;
  const rounded = Math.round(price * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}
