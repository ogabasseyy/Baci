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
