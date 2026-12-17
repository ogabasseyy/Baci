import { describe, expect, it } from 'vitest';
import { isBuyerRating } from './is-buyer-rating';

const receipt = {
  id: 'review',
  product_id: 'item',
  rating: 4,
  status: 'pending',
  created_at: '2026-12-16T00:00:00Z',
};

describe('isBuyerRating', () => {
  it.each([
    'approved',
    'pending',
    'rejected',
  ])('accepts a %s receipt', (status) => {
    expect(isBuyerRating({ ...receipt, status })).toBe(true);
  });
  it.each([
    null,
    'unknown',
    {},
    { ...receipt, created_at: 'invalid' },
    { ...receipt, rating: 4.5 },
    { ...receipt, product_id: '' },
  ])('rejects invalid data %j', (input) => {
    expect(isBuyerRating(input)).toBe(false);
  });
});
