import { describe, expect, it } from 'vitest';
import {
  buildSearchRefinementBrandIds,
  getSearchRefinementFieldIds,
} from './search-refinement-field-ids';

describe('getSearchRefinementFieldIds', () => {
  it('returns distinct scoped IDs for every refinement control', () => {
    const ids = getSearchRefinementFieldIds('r1');

    expect(ids.category).toBe('r1-category');
    expect(ids.minPrice).toBe('r1-min-price');
    expect(ids.maxPrice).toBe('r1-max-price');
    expect(ids.brandSearch).toBe('r1-brand-search');
    expect(ids.processor).toBe('r1-processor');
    expect(ids.condition).toBe('r1-condition');
    expect(ids.minRating).toBe('r1-min-rating');
  });

  it('namespaces separate instances so desktop and mobile sheets never collide', () => {
    const desktop = getSearchRefinementFieldIds('desktop');
    const mobile = getSearchRefinementFieldIds('mobile');

    expect(desktop.category).not.toBe(mobile.category);
  });
});

describe('buildSearchRefinementBrandIds', () => {
  it('derives stable slugified IDs under a dedicated namespace and prevents suffix or brand-search collisions', () => {
    const fieldIds = getSearchRefinementFieldIds('r1');
    const ids = buildSearchRefinementBrandIds('r1', [
      'A/B Tech',
      'A B Tech',
      'A B Tech-2',
      'Search',
      '---',
    ]);

    expect(ids.get('A/B Tech')).toBe('r1-brand-option-a-b-tech');
    expect(ids.get('A B Tech')).toBe('r1-brand-option-a-b-tech-2');
    expect(ids.get('A B Tech-2')).toBe('r1-brand-option-a-b-tech-2-2');
    expect(ids.get('Search')).toBe('r1-brand-option-search');
    expect(ids.get('---')).toBe('r1-brand-option-option');

    const allIds = [...ids.values(), fieldIds.brandSearch];
    expect(new Set(allIds).size).toBe(allIds.length);
  });
});
