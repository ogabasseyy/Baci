export interface CurrencyConfig {
  code: string;
  symbol: string;
  locale: string;
}

/**
 * Common options for compact currency display (no decimals)
 * constant reference to avoid object creation on every render
 */
export const COMPACT_OPTIONS = {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
} as const satisfies Partial<Intl.NumberFormatOptions>;

const FORMATTER_CACHE = new Map<string, Intl.NumberFormat>();
const MAX_CACHE_SIZE = 100;
const MIN_FRACTION_DIGITS = 0;
const MAX_FRACTION_DIGITS = 20;

function normalizeFractionDigits(
  value: number | undefined
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }

  return Math.min(
    MAX_FRACTION_DIGITS,
    Math.max(MIN_FRACTION_DIGITS, Math.trunc(value))
  );
}

function normalizeNumberFormatOptions(
  options?: Partial<Intl.NumberFormatOptions>
): Partial<Intl.NumberFormatOptions> | undefined {
  if (!options) {
    return undefined;
  }

  const normalizedOptions: Partial<Intl.NumberFormatOptions> = { ...options };
  const minimumFractionDigits = normalizeFractionDigits(
    options.minimumFractionDigits
  );
  const maximumFractionDigits = normalizeFractionDigits(
    options.maximumFractionDigits
  );

  delete normalizedOptions.minimumFractionDigits;
  delete normalizedOptions.maximumFractionDigits;

  if (minimumFractionDigits !== undefined) {
    normalizedOptions.minimumFractionDigits = minimumFractionDigits;
  }

  if (maximumFractionDigits !== undefined) {
    const effectiveMinimumFractionDigits =
      minimumFractionDigits ?? Math.min(2, maximumFractionDigits);
    normalizedOptions.minimumFractionDigits = effectiveMinimumFractionDigits;
    normalizedOptions.maximumFractionDigits = Math.max(
      maximumFractionDigits,
      effectiveMinimumFractionDigits
    );
  } else if (minimumFractionDigits !== undefined) {
    normalizedOptions.maximumFractionDigits = Math.max(
      2,
      minimumFractionDigits
    );
  }

  return normalizedOptions;
}

/**
 * Optimized currency formatter using a pre-calculated config
 * Avoids recalculating config on every call
 */
export function formatCurrencyWithConfig(
  amount: number,
  config: CurrencyConfig,
  options?: Partial<Intl.NumberFormatOptions>
): string {
  const normalizedOptions = normalizeNumberFormatOptions(options);

  try {
    let cacheKey: string;

    // Optimized: check for reference equality first for COMPACT_OPTIONS to skip JSON.stringify
    if (options === COMPACT_OPTIONS) {
      cacheKey = `${config.locale}:${config.code}:compact`;
    } else if (
      !normalizedOptions ||
      Object.keys(normalizedOptions).length === 0
    ) {
      cacheKey = `${config.locale}:${config.code}`;
    } else {
      cacheKey = JSON.stringify({
        locale: config.locale,
        currency: config.code,
        ...normalizedOptions,
      });
    }

    let formatter = FORMATTER_CACHE.get(cacheKey);

    if (!formatter) {
      formatter = new Intl.NumberFormat(config.locale, {
        style: 'currency',
        currency: config.code,
        currencyDisplay: 'symbol',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        ...normalizedOptions,
      });

      // LRU eviction: remove least-recently-used entry when cache is full
      if (FORMATTER_CACHE.size >= MAX_CACHE_SIZE) {
        const firstKey = FORMATTER_CACHE.keys().next().value;
        if (firstKey !== undefined) {
          FORMATTER_CACHE.delete(firstKey);
        }
      }
      FORMATTER_CACHE.set(cacheKey, formatter);
    } else {
      // Move to end to indicate "Recent" usage (LRU order)
      FORMATTER_CACHE.delete(cacheKey);
      FORMATTER_CACHE.set(cacheKey, formatter);
    }

    return formatter.format(amount);
  } catch {
    // Fallback for unsupported locales
    const digits = normalizedOptions?.maximumFractionDigits ?? 2;
    return `${config.symbol}${amount.toFixed(digits)}`;
  }
}
