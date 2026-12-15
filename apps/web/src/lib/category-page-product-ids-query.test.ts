import { describe, expect, it, vi } from 'vitest';
import type { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import {
  buildCategoryPageProductIdsQuery,
  extractCategoryPageProductIds,
  sanitizeLegacyCategorySearchTerm,
} from './category-page-product-ids-query';

function createMockSupabase() {
  const mockOr = vi.fn();
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    not: () => query,
    or: (...args: unknown[]) => {
      mockOr(...args);
      return query;
    },
    order: () => query,
  };
  return {
    mockOr,
    supabase: {
      from: () => query,
    } as unknown as ReturnType<typeof getPublicSupabaseClient>,
  };
}

describe('category-page-product-ids-query', () => {
  it.each([
    '/*',
    '*',
    '***',
    '%',
    '_',
    '(),.%*',
    '":*()',
    '""',
    '   ',
  ])('rejects wildcard-only or punctuation-only legacy category term %j instead of emitting PostgREST wildcards', (raw) => {
    const { supabase, mockOr } = createMockSupabase();

    expect(sanitizeLegacyCategorySearchTerm(raw)).toBe('');
    expect(() =>
      buildCategoryPageProductIdsQuery(supabase, 'merchant-1', {
        kind: 'legacy',
        categoryName: raw,
      })
    ).toThrow('Legacy category search term cannot be empty after sanitization');
    expect(mockOr).not.toHaveBeenCalled();
  });

  it('escapes SQL wildcards and double-quotes PostgREST .or() terms without rewriting punctuation in category names', () => {
    const { supabase, mockOr } = createMockSupabase();

    buildCategoryPageProductIdsQuery(supabase, 'merchant-1', {
      kind: 'legacy',
      categoryName: '100% "Cotton":_Wear()',
    });

    expect(mockOr).toHaveBeenCalledWith(
      'category.ilike."%100\\\\% \\"Cotton\\":\\\\_Wear()%",brand.ilike."%100\\\\% \\"Cotton\\":\\\\_Wear()%",name.ilike."%100\\\\% \\"Cotton\\":\\\\_Wear()%"'
    );
  });

  it('uses PostgREST imatch with escaped POSIX regex metacharacters so literal asterisks in category names remain searchable without wildcard expansion', () => {
    const { supabase, mockOr } = createMockSupabase();

    buildCategoryPageProductIdsQuery(supabase, 'merchant-1', {
      kind: 'legacy',
      categoryName: 'Phones * Accessories (Pro)',
    });

    expect(mockOr).toHaveBeenCalledWith(
      'category.imatch."Phones \\\\* Accessories \\\\(Pro\\\\)",brand.imatch."Phones \\\\* Accessories \\\\(Pro\\\\)",name.imatch."Phones \\\\* Accessories \\\\(Pro\\\\)"'
    );
  });

  it('extracts non-empty string product IDs defensively', () => {
    expect(
      extractCategoryPageProductIds([
        { id: 'prod-1' },
        { id: null },
        {},
        { id: 'prod-2' },
      ])
    ).toEqual(['prod-1', 'prod-2']);
    expect(extractCategoryPageProductIds(null)).toEqual([]);
  });
});
