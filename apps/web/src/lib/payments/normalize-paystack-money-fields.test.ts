import { describe, expect, it } from 'vitest';
import {
  normalizePaystackMinorInt,
  normalizePaystackMoneyFieldsInPlace,
  normalizePaystackMoneyRecord,
} from './normalize-paystack-money-fields';

describe('normalizePaystackMinorInt', () => {
  it('accepts safe non-negative integers and canonical digit strings', () => {
    expect(normalizePaystackMinorInt(0)).toBe(0);
    expect(normalizePaystackMinorInt(28_680_478)).toBe(28_680_478);
    expect(normalizePaystackMinorInt('28680478')).toBe(28_680_478);
    expect(normalizePaystackMinorInt(' 200000 ')).toBe(200_000);
  });

  it('rejects negative, fractional, malformed, and unsafe values', () => {
    expect(normalizePaystackMinorInt(-1)).toBeUndefined();
    expect(normalizePaystackMinorInt(12.5)).toBeUndefined();
    expect(normalizePaystackMinorInt('12.50')).toBeUndefined();
    expect(normalizePaystackMinorInt('invalid')).toBeUndefined();
    expect(normalizePaystackMinorInt(null)).toBeUndefined();
    expect(normalizePaystackMinorInt(undefined)).toBeUndefined();
  });
});

describe('normalizePaystackMoneyRecord', () => {
  it('returns a shallow normalized copy without mutating the source object', () => {
    const raw: Record<string, unknown> = {
      amount: '28880478',
      requested_amount: '28680478',
      fees: '200000',
      fees_split: {
        paystack: '200000',
        integration: '0',
        subaccount: '28680478',
        params: { bearer: 'subaccount' },
      },
      extra: 'kept',
    };

    const normalized = normalizePaystackMoneyRecord(raw);

    expect(normalized).toEqual({
      amount: 28_880_478,
      requested_amount: 28_680_478,
      fees: 200_000,
      fees_split: {
        paystack: 200_000,
        integration: 0,
        subaccount: 28_680_478,
        params: { bearer: 'subaccount' },
      },
      extra: 'kept',
    });
    expect(raw.amount).toBe('28880478');
  });

  it('preserves malformed non-numeric fields untouched for fail-closed callers', () => {
    const raw = {
      amount: '28880478',
      requested_amount: 'not-a-number',
      fees_split: null,
    };

    expect(normalizePaystackMoneyRecord(raw)).toEqual({
      amount: 28_880_478,
      requested_amount: 'not-a-number',
      fees_split: null,
    });
  });
});

describe('normalizePaystackMoneyFieldsInPlace', () => {
  it('updates money and fees_split fields directly on the target record', () => {
    const record: Record<string, unknown> = {
      amount: '28880478',
      requested_amount: '28680478',
      fees: '200000',
      fees_split: {
        paystack: '200000',
        integration: '0',
        subaccount: '28680478',
      },
    };

    normalizePaystackMoneyFieldsInPlace(record);

    expect(record).toEqual({
      amount: 28_880_478,
      requested_amount: 28_680_478,
      fees: 200_000,
      fees_split: {
        paystack: 200_000,
        integration: 0,
        subaccount: 28_680_478,
      },
    });
  });
});
