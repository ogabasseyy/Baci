import { describe, expect, it } from 'vitest';
import {
  sanitizeCoordinates,
  validateOrderDate,
} from './manual-order-validation';

const now = new Date('2026-07-02T12:00:00.000Z');

describe('validateOrderDate', () => {
  it('rejects invalid dates', () => {
    expect(() => validateOrderDate(new Date('invalid'), now)).toThrow(
      'Invalid order date'
    );
  });

  it('accepts past and current dates', () => {
    expect(() =>
      validateOrderDate(new Date('2026-07-02T11:59:59.000Z'), now)
    ).not.toThrow();
  });

  it('accepts the exact future tolerance boundary', () => {
    expect(() =>
      validateOrderDate(new Date(now.getTime() + 60_000), now)
    ).not.toThrow();
  });

  it('rejects dates beyond the future tolerance', () => {
    expect(() =>
      validateOrderDate(new Date(now.getTime() + 60_001), now)
    ).toThrow('Order date cannot be in the future');
  });
});

describe('sanitizeCoordinates', () => {
  it('returns finite in-range paired coordinates', () => {
    expect(sanitizeCoordinates(6.6, 3.35)).toEqual({
      latitude: 6.6,
      longitude: 3.35,
    });
    expect(sanitizeCoordinates(-90, 180)).toEqual({
      latitude: -90,
      longitude: 180,
    });
  });

  it('drops missing, non-finite, or out-of-range coordinates', () => {
    expect(sanitizeCoordinates(undefined, 3.35)).toEqual({});
    expect(sanitizeCoordinates(Number.NaN, 3.35)).toEqual({});
    expect(sanitizeCoordinates(6.6, Number.POSITIVE_INFINITY)).toEqual({});
    expect(sanitizeCoordinates(90.01, 3.35)).toEqual({});
    expect(sanitizeCoordinates(6.6, -180.01)).toEqual({});
  });
});
