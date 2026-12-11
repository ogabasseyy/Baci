import { describe, expect, it } from 'vitest';
import { buildCatalogSearchSuggestions } from './search-suggestions';

describe('catalog search suggestions', () => {
  it('offers observed conditions and a budget with matching products', () => {
    const suggestions = buildCatalogSearchSuggestions('iphone', 'iphone', [
      { price: 250000, condition: 'used' },
      { price: 900000, condition: 'new' },
    ]);
    expect(suggestions.map((item) => item.label)).toEqual([
      'Used iphone',
      'New iphone',
      'iphone up to ₦300,000',
    ]);
    expect(suggestions[2].proposal.filters.maxPrice).toBe(300000);
  });
  it('never suggests unavailable conditions or invents a price from missing rows', () => {
    expect(buildCatalogSearchSuggestions('iphone', 'iphone', [])).toEqual([]);
    expect(
      buildCatalogSearchSuggestions('iphone', 'iphone', [
        { price: Number.NaN, condition: 'new' },
      ]).map((s) => s.label)
    ).toEqual(['New iphone']);
  });
  it('suppresses stale suggestions while a different query is loading', () => {
    expect(
      buildCatalogSearchSuggestions('samsung', 'iphone', [
        { price: 100, condition: 'used' },
      ])
    ).toEqual([]);
    expect(
      buildCatalogSearchSuggestions('!!', '!!', [
        { price: 100, condition: 'used' },
      ])
    ).toEqual([]);
  });
  it('scales the budget to the storefront currency instead of naira steps', () => {
    const suggestions = buildCatalogSearchSuggestions(
      'iphone',
      'iphone',
      [
        { price: 380, condition: 'used' },
        { price: 1200, condition: 'new' },
      ],
      { currency: 'USD' }
    );
    const budget = suggestions.find((item) => item.label.includes('up to'));
    expect(budget?.label).toBe('iphone up to $400');
    expect(budget?.proposal.filters.maxPrice).toBe(400);
  });
  it('falls back to a plain code label for unknown currencies', () => {
    const suggestions = buildCatalogSearchSuggestions(
      'iphone',
      'iphone',
      [
        { price: 380, condition: 'used' },
        { price: 1200, condition: 'new' },
      ],
      { currency: 'XX' }
    );
    const budget = suggestions.find((item) => item.label.includes('up to'));
    expect(budget?.label).toBe('iphone up to XX 400');
    expect(budget?.proposal.filters.maxPrice).toBe(400);
  });
  it('preserves fractional budget thresholds in the suggestion label', () => {
    const suggestions = buildCatalogSearchSuggestions(
      'cable',
      'cable',
      [
        { price: 0.38, condition: 'used' },
        { price: 1.2, condition: 'new' },
      ],
      { currency: 'USD' }
    );
    const budget = suggestions.find((item) => item.label.includes('up to'));
    expect(budget?.label).toBe('cable up to $0.4');
    expect(budget?.proposal.filters.maxPrice).toBe(0.4);
  });
  it('recognizes catalog condition aliases via canonical mapping', () => {
    expect(
      buildCatalogSearchSuggestions('iphone', 'iphone', [
        { price: 250000, condition: 'uk_used' },
        { price: 400000, condition: 'refurbished' },
      ]).map((s) => s.label)
    ).toEqual(['Used iphone', 'Open-box iphone', 'iphone up to ₦300,000']);
  });

  it('surfaces Nigerian electronics condition labels when requested while keeping canonical filters', () => {
    const suggestions = buildCatalogSearchSuggestions(
      'iphone 15',
      'iphone 15',
      [
        { price: 650000, condition: 'uk_used' },
        { price: 950000, condition: 'new' },
        { price: 820000, condition: 'open_box' },
      ],
      { conditionPreset: 'nigerian_electronics' }
    );

    expect(suggestions.map((item) => item.label)).toEqual([
      'Tested UK Used iphone 15',
      'Brand New iphone 15',
      'Open Box iphone 15',
      'iphone 15 up to ₦900,000',
    ]);
    expect(suggestions[0]?.proposal.filters).toEqual({ condition: 'used' });
    expect(suggestions[1]?.proposal.filters).toEqual({ condition: 'new' });
    expect(suggestions[2]?.proposal.filters).toEqual({
      condition: 'open_box',
    });
  });
});

it('only offers mobile refinements that narrow the visible matches', () => {
  const products = [
    { price: 370000, condition: 'used' },
    { price: 540000, condition: 'uk_used' },
    { price: 710000, condition: 'used' },
  ];
  expect(
    buildCatalogSearchSuggestions('iphone 14', 'iphone 14', products, {
      activeFilters: {},
    }).map(({ label }) => label)
  ).toEqual(['Up to ₦600,000']);
  expect(
    buildCatalogSearchSuggestions('iphone 14', 'iphone 14', products, {
      activeFilters: { condition: 'used', maxPrice: 600000 },
    })
  ).toEqual([]);
});
