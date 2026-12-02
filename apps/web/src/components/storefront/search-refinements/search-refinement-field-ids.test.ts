import { describe, expect, it } from 'vitest';
import { getSearchRefinementFieldIds } from './search-refinement-field-ids';

describe('getSearchRefinementFieldIds', () => {
  it('returns distinct scoped IDs for every refinement control', () => {
    const ids = getSearchRefinementFieldIds('r1');

    expect(ids.category).toBe('r1-category');
    expect(ids.minPrice).toBe('r1-min-price');
    expect(ids.maxPrice).toBe('r1-max-price');
    expect(ids.brandSearch).toBe('r1-brand-search');
    expect(ids.brandOption(0)).toBe('r1-brand-0');
    expect(ids.brandOption(2)).toBe('r1-brand-2');
    expect(ids.processor).toBe('r1-processor');
    expect(ids.condition).toBe('r1-condition');
    expect(ids.minRating).toBe('r1-min-rating');
  });

  it('namespaces separate instances so desktop and mobile sheets never collide', () => {
    const desktop = getSearchRefinementFieldIds('desktop');
    const mobile = getSearchRefinementFieldIds('mobile');

    expect(desktop.category).not.toBe(mobile.category);
    expect(desktop.brandOption(0)).not.toBe(mobile.brandOption(0));
  });
});
