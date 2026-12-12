import { describe, expect, it } from 'vitest';
import type { getStorefrontCategories } from '@/lib/cached-data';
import { normalizeProductIndexCategories } from './normalize-product-index-categories';

type StorefrontCategories = Awaited<
  ReturnType<typeof getStorefrontCategories>
>['categories'];

function makeCategory(
  overrides: Partial<StorefrontCategories[number]>
): StorefrontCategories[number] {
  return {
    id: 'cat-1',
    name: 'Phones',
    slug: 'phones',
    is_active: true,
    ...overrides,
  } as StorefrontCategories[number];
}

describe('normalizeProductIndexCategories', () => {
  it('canonicalizes active category slugs and preserves distinct categories', () => {
    const categories: StorefrontCategories = [
      makeCategory({ id: '1', name: 'Samsung', slug: ' Samsung ' }),
      makeCategory({
        id: '2',
        name: 'Smartphones',
        slug: 'smartphones',
        is_active: undefined,
      }),
    ];

    const result = normalizeProductIndexCategories(categories);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: '1',
      slug: 'samsung',
      canonicalSlug: 'samsung',
    });
    expect(result[1]).toMatchObject({
      id: '2',
      slug: 'smartphones',
      canonicalSlug: 'smartphones',
    });
  });

  it('filters out inactive categories and blank or nullish slugs', () => {
    const categories: StorefrontCategories = [
      makeCategory({ id: '1', slug: 'laptops', is_active: false }),
      makeCategory({ id: '2', slug: '   ', is_active: true }),
      makeCategory({ id: '3', slug: '', is_active: true }),
      makeCategory({
        id: '4',
        slug: null as unknown as string,
        is_active: true,
      }),
      makeCategory({ id: '5', slug: 'Audio', is_active: true }),
    ];

    const result = normalizeProductIndexCategories(categories);

    expect(result.map((c) => c.canonicalSlug)).toEqual(['audio']);
  });

  it('collapses case and whitespace duplicates while keeping canonical slug', () => {
    const categories: StorefrontCategories = [
      makeCategory({ id: '1', name: 'Phones', slug: 'Phones' }),
      makeCategory({ id: '2', name: 'Phones Dup', slug: '  phones  ' }),
    ];

    const result = normalizeProductIndexCategories(categories);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: '2',
      slug: 'phones',
      canonicalSlug: 'phones',
    });
  });

  it('returns an empty array for empty input', () => {
    expect(normalizeProductIndexCategories([])).toEqual([]);
  });
});
