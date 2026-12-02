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
  it('derives stable slugified IDs and resolves slug collisions deterministically', () => {
    const ids = buildSearchRefinementBrandIds('r1', [
      'Apple',
      'A/B Tech',
      'A B Tech',
      '---',
    ]);

    expect(ids.get('Apple')).toBe('r1-brand-apple');
    expect(ids.get('A/B Tech')).toBe('r1-brand-a-b-tech');
    expect(ids.get('A B Tech')).toBe('r1-brand-a-b-tech-2');
    expect(ids.get('---')).toBe('r1-brand-option');
  });
});
