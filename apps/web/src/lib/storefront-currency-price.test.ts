import { describe, expect, it } from 'vitest';
import {
  getCurrencyFractionDigits,
  normalizeSeoCurrencyPrice,
  shouldRoundCurrencyToWholeUnits,
} from './storefront-currency-price';

describe('storefront-currency-price', () => {
  describe('getCurrencyFractionDigits', () => {
    it('resolves ISO 4217 0-, 2-, and 3-decimal currencies via Intl metadata', () => {
      for (const code of ['JPY', 'KRW', 'XOF', 'VND', 'CLP']) {
        expect(getCurrencyFractionDigits(code)).toBe(0);
      }
      for (const code of ['NGN', 'TZS', 'USD', 'GBP', 'EUR']) {
        expect(getCurrencyFractionDigits(code)).toBe(2);
      }
      for (const code of ['BHD', 'kwd', ' OMR ', 'JOD', 'TND']) {
        expect(getCurrencyFractionDigits(code)).toBe(3);
      }
      for (const fallback of ['INVALID', '12$', '', null, undefined]) {
        expect(getCurrencyFractionDigits(fallback)).toBe(2);
      }
    });
  });

  describe('shouldRoundCurrencyToWholeUnits', () => {
    it('identifies ISO 4217 zero-decimal currencies case-insensitively via Intl minor-unit metadata', () => {
      for (const code of [
        'JPY',
        'krw',
        ' RWF ',
        'ugx',
        'XAF',
        'XOF',
        'VND',
        'clp',
        'ISK',
        'PYG',
        'BIF',
        'GNF',
      ]) {
        expect(shouldRoundCurrencyToWholeUnits(code)).toBe(true);
      }
    });

    it('treats decimal currencies and invalid codes as non-zero-decimal', () => {
      for (const code of [
        'NGN',
        'ngn',
        'TZS',
        'tzs',
        'USD',
        'GBP',
        'EUR',
        'CAD',
        'AUD',
        'KES',
        'GHS',
        'ZAR',
        'BHD',
        'KWD',
        'OMR',
        'JOD',
        'TND',
        'INVALID',
        '12$',
        '',
        null,
        undefined,
      ]) {
        expect(shouldRoundCurrencyToWholeUnits(code)).toBe(false);
      }
    });
  });

  describe('normalizeSeoCurrencyPrice', () => {
    it('preserves up to two decimal places for 2-decimal currencies like NGN, TZS, and USD', () => {
      expect(normalizeSeoCurrencyPrice(1499.99, 'NGN')).toBe(1499.99);
      expect(normalizeSeoCurrencyPrice(99.5, 'TZS')).toBe(99.5);
      expect(normalizeSeoCurrencyPrice(19.996, 'USD')).toBe(20);
      expect(normalizeSeoCurrencyPrice(19.994, 'USD')).toBe(19.99);
      expect(normalizeSeoCurrencyPrice(-0.001, 'NGN')).toBe(0);
    });

    it('preserves three decimal places for ISO 4217 3-decimal currencies like BHD, KWD, OMR, JOD, and TND', () => {
      expect(normalizeSeoCurrencyPrice(1.234, 'BHD')).toBe(1.234);
      expect(normalizeSeoCurrencyPrice(1.2346, 'BHD')).toBe(1.235);
      expect(normalizeSeoCurrencyPrice(2.505, 'KWD')).toBe(2.505);
      expect(normalizeSeoCurrencyPrice(14.3754, 'OMR')).toBe(14.375);
      expect(normalizeSeoCurrencyPrice(9.125, 'JOD')).toBe(9.125);
      expect(normalizeSeoCurrencyPrice(3.005, 'TND')).toBe(3.005);
      expect(normalizeSeoCurrencyPrice(-0.0001, 'KWD')).toBe(0);
    });

    it('rounds ISO 4217 zero-decimal currencies to whole units without producing -0', () => {
      expect(normalizeSeoCurrencyPrice(1250.6, 'JPY')).toBe(1251);
      expect(normalizeSeoCurrencyPrice(1250.4, 'XOF')).toBe(1250);
      expect(normalizeSeoCurrencyPrice(25000.7, 'VND')).toBe(25001);
      expect(normalizeSeoCurrencyPrice(9990.4, 'CLP')).toBe(9990);
      expect(normalizeSeoCurrencyPrice(-0.1, 'JPY')).toBe(0);
    });

    it('returns non-finite numbers unchanged', () => {
      expect(Number.isNaN(normalizeSeoCurrencyPrice(Number.NaN, 'NGN'))).toBe(
        true
      );
      expect(normalizeSeoCurrencyPrice(Number.POSITIVE_INFINITY, 'JPY')).toBe(
        Number.POSITIVE_INFINITY
      );
    });
  });
});
