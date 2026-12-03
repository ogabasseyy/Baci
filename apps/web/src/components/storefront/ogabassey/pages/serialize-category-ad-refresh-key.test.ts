import { describe, expect, it } from 'vitest';
import type { FilterState } from '../components/CategoryFiltersSidebar';
import { serializeCategoryAdRefreshKey } from './serialize-category-ad-refresh-key';

const baseFilters: FilterState = {
  brand: [],
  colors: [],
  condition: [],
  displaySize: [],
  displayType: [],
  graphics: [],
  maxPrice: 5_000_000,
  minPrice: 0,
  ram: [],
  simType: [],
  storage: [],
};

describe('serializeCategoryAdRefreshKey', () => {
  it('produces distinct keys when switching between filters that yield equal product counts', () => {
    const appleKey = serializeCategoryAdRefreshKey(
      { ...baseFilters, brand: ['Apple'] },
      1,
      'grid'
    );
    const samsungKey = serializeCategoryAdRefreshKey(
      { ...baseFilters, brand: ['Samsung'] },
      1,
      'grid'
    );

    expect(appleKey).not.toBe(samsungKey);
  });

  it('normalizes option ordering and incorporates page number and view mode', () => {
    const first = serializeCategoryAdRefreshKey(
      { ...baseFilters, storage: ['256GB', '128GB'] },
      2,
      'list'
    );
    const second = serializeCategoryAdRefreshKey(
      { ...baseFilters, storage: ['128GB', '256GB'] },
      2,
      'list'
    );
    const nextPage = serializeCategoryAdRefreshKey(
      { ...baseFilters, storage: ['128GB', '256GB'] },
      3,
      'list'
    );

    expect(first).toBe(second);
    expect(first).not.toBe(nextPage);
  });

  it('handles partial filter objects safely without throwing', () => {
    expect(() => serializeCategoryAdRefreshKey({}, 1, 'grid')).not.toThrow();
  });
});
