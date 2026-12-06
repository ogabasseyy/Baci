import { describe, expect, it } from 'vitest';
import { sanitizeCoordinates } from './sanitize-coordinates';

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
