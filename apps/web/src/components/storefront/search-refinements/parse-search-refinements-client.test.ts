import {
  parseSearchRefinements,
  type RefinementParams,
} from '@baci/shared/lib';
import { describe, expect, it } from 'vitest';
import { parseSearchRefinementsClient } from './parse-search-refinements-client';

const CASES: Array<{ name: string; input: RefinementParams }> = [
  { name: 'empty params', input: {} },
  {
    name: 'full valid params with trimming and brand dedup/sort',
    input: {
      brand: ['Samsung', 'Apple', 'Samsung'],
      category: '123e4567-e89b-12d3-a456-426614174000',
      condition: 'open_box',
      processor: '  M3 Pro  ',
      minPrice: '100.50',
      maxPrice: '999.99',
      minRating: '4.5',
      sort: 'price_asc',
    },
  },
  {
    name: 'blank price strings and falsy optional strings coerce to undefined',
    input: {
      brand: 'Google',
      category: '',
      condition: '',
      processor: '',
      minPrice: '   ',
      maxPrice: '',
      minRating: '',
    },
  },
  {
    name: 'array sort error takes precedence over invalid filters',
    input: {
      sort: ['price_asc', 'price_desc'],
      minPrice: 'bad',
    },
  },
  {
    name: 'invalid sort error takes precedence over invalid filters',
    input: {
      sort: 'unknown_sort',
      minPrice: 'bad',
    },
  },
  {
    name: 'minPrice exceeding maxPrice fails',
    input: { minPrice: '500', maxPrice: '100' },
  },
  {
    name: 'rejects array price parameters matching zod schema',
    input: { minPrice: ['100', '200'] },
  },
  {
    name: 'rejects >2 decimal places in price',
    input: { maxPrice: '10.999' },
  },
  {
    name: 'rejects rating above 5',
    input: { minRating: '5.5' },
  },
  {
    name: 'rejects whitespace-only brand',
    input: { brand: ['   '] },
  },
  {
    name: 'accepts or rejects nil UUID matching zod schema',
    input: { category: '00000000-0000-0000-0000-000000000000' },
  },
  {
    name: 'accepts or rejects max UUID matching zod schema',
    input: { category: 'ffffffff-ffff-ffff-ffff-ffffffffffff' },
  },
  {
    name: 'rejects invalid category UUID',
    input: { category: 'not-a-uuid' },
  },
  {
    name: 'rejects processor over 80 chars',
    input: { processor: 'A'.repeat(81) },
  },
  {
    name: 'rejects >50 unique brands',
    input: {
      brand: Array.from({ length: 51 }, (_, index) => `Brand-${index}`),
    },
  },
  {
    name: 'accepts zero-valued numeric prices and rating',
    input: {
      minPrice: 0,
      maxPrice: 0,
      minRating: 0,
    } as unknown as RefinementParams,
  },
  {
    name: 'accepts positive numeric prices and rating',
    input: {
      minPrice: 100.5,
      maxPrice: 999.99,
      minRating: 4.5,
    } as unknown as RefinementParams,
  },
  {
    name: 'rejects negative numeric minPrice',
    input: { minPrice: -1 } as unknown as RefinementParams,
  },
  {
    name: 'rejects NaN maxPrice',
    input: { maxPrice: Number.NaN } as unknown as RefinementParams,
  },
  {
    name: 'rejects numeric rating above 5',
    input: { minRating: 6 } as unknown as RefinementParams,
  },
  {
    name: 'rejects non-string numeric brand element',
    input: { brand: [123, 'Apple'] } as unknown as RefinementParams,
  },
  {
    name: 'rejects null brand element',
    input: { brand: [null] } as unknown as RefinementParams,
  },
  {
    name: 'rejects array category value',
    input: {
      category: ['123e4567-e89b-12d3-a456-426614174000'],
    } as unknown as RefinementParams,
  },
  {
    name: 'rejects truthy boolean condition',
    input: { condition: true } as unknown as RefinementParams,
  },
  {
    name: 'treats falsy non-string optional fields consistently with zod',
    input: {
      condition: false,
      category: 0,
      processor: false,
    } as unknown as RefinementParams,
  },
  {
    name: 'rejects non-zero numeric category',
    input: { category: 123 } as unknown as RefinementParams,
  },
  {
    name: 'rejects boolean minPrice',
    input: { minPrice: true } as unknown as RefinementParams,
  },
  {
    name: 'rejects boolean sort',
    input: { sort: false } as unknown as RefinementParams,
  },
];

describe('parseSearchRefinementsClient parity with parseSearchRefinements', () => {
  it.each(CASES)('matches shared parser for $name', ({ input }) => {
    expect(parseSearchRefinementsClient(input)).toEqual(
      parseSearchRefinements(input)
    );
  });
});
