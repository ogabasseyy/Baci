import { expect, it } from 'vitest';
import {
  COMPACT_OPTIONS,
  formatCurrencyWithConfig,
} from './format-configured-currency';

const config = { code: 'USD', symbol: '$', locale: 'en-US' };
it('keeps compact and standard prices separate across cached calls', () => {
  expect(formatCurrencyWithConfig(1250.6, config)).toBe('$1,250.60');
  expect(formatCurrencyWithConfig(1250.6, config, COMPACT_OPTIONS)).toBe(
    '$1,251'
  );
  expect(formatCurrencyWithConfig(1250.6, config)).toBe('$1,250.60');
});
it('normalizes conflicting precision and preserves the configured fallback symbol', () => {
  const options = { minimumFractionDigits: 3, maximumFractionDigits: 1 };
  expect(formatCurrencyWithConfig(45, config, options)).toBe('$45.000');
  expect(
    formatCurrencyWithConfig(
      45,
      { ...config, locale: 'bad_locale', symbol: '₦' },
      options
    )
  ).toBe('₦45.000');
});
