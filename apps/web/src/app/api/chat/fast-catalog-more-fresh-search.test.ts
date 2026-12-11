import { describe, expect, it } from 'vitest';
import { interpretFastCatalogIntent } from './fast-catalog-intent';

const categories = [
  { id: 'phones', name: 'Smartphones', slug: 'smartphones' },
  { id: 'accessories', name: 'Accessories', slug: 'accessories' },
  { id: 'earbuds', name: 'Earbuds', slug: 'earbuds' },
];

describe('pending complete search after a more-options product switch', () => {
  it.each([
    ['chargers', 'cases'],
    ['cases', 'chargers'],
    ['phone cases', 'phones'],
    ['earbuds', 'cases'],
  ])('asks for a fresh search when more %s changes to %s', (original, next) => {
    const turns = [
      `Show ${original} under ₦20,000`,
      `Show me more ${next}, same budget`,
    ];
    for (const followUp of [[], ['How much?'], ['More options', 'How much?']]) {
      expect(
        interpretFastCatalogIntent([...turns, ...followUp], categories, 'NGN')
      ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
    }
  });

  it('retains a matching accessory subject and budget for the next price question', () => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show chargers under ₦20,000',
          'Show me more chargers, same budget',
          'How much?',
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'search', query: 'charger', maxPrice: 20_000 });
  });

  it.each([
    'up to',
    'at most',
    'no more than',
    'not more than',
  ])('uses the saved inclusive ceiling for %s my budget', (comparator) => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show me phones with a budget of ₦400,000',
          `Show me phones ${comparator} my budget`,
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({
      kind: 'search',
      maxPrice: 400_000,
      exclusiveMaxPrice: false,
    });
  });

  it.each([
    'under',
    'below',
    'less than',
  ])('uses a strict price limit for %s my budget', (comparator) => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show me phones with a budget of ₦400,000',
          `Show me phones ${comparator} my budget`,
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({
      kind: 'search',
      maxPrice: 400_000,
      exclusiveMaxPrice: true,
    });
  });

  it.each([
    'phones',
    'laptops',
    'tablets',
    'earbuds',
  ])('recognizes the saved ceiling for a request for more %s', (productType) => {
    expect(
      interpretFastCatalogIntent(
        [
          `Show me ${productType} under ₦400,000`,
          `Show me more ${productType}, same budget`,
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-results' });
  });

  it('requires a fresh budget if there is no matching shopping context', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show laptops under ₦1m', 'Show me more phones, same budget'],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
  });

  it.each([
    'as before',
    'as earlier',
    'as last time',
  ])('keeps the ceiling for more laptops on the same budget %s', (qualifier) => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show laptops under ₦1m',
          `Show me more laptops, same budget ${qualifier}`,
        ],
        [...categories, { id: 'laptops', name: 'Laptops', slug: 'laptops' }],
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-results' });
  });

  it('does not request more results when the previous turn references an unavailable category budget', () => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show phones under ₦400,000',
          'Show laptops within my budget',
          'Show more',
        ],
        [...categories, { id: 'laptops', name: 'Laptops', slug: 'laptops' }],
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
  });

  it.each([
    ['More iPhones', 'iPhone 16', 'iPhone 15'],
    ['More iPhones', 'iPhone 16', 'Under 300k', 'iPhone 15'],
    ['More iPhones', 'iPhone 16 under 500 USD', 'iPhone 15'],
    ['More iPhones', 'iPhone 16 under 300k with 256GB', 'iPhone 15'],
    ['More iPhones', 'iPhone 16 under 300k more than 100k', 'iPhone 15'],
  ])('does not lose the previous budget through incomplete replies: %j', (...replies) => {
    expect(
      interpretFastCatalogIntent(
        ['Show Samsung phones under 500k', ...replies],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
  });

  it('accepts a later complete search with a valid explicit budget', () => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show Samsung phones under 500k',
          'More iPhones',
          'iPhone 16',
          'Show iPhone 15 under 300k',
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'search', query: 'iPhone 15', maxPrice: 300_000 });
  });

  it('accepts a valid category-only product and budget after a switch', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show Samsung phones under 500k', 'More iPhones', 'Phones under 300k'],
        categories,
        'NGN'
      )
    ).toMatchObject({
      kind: 'search',
      categoryId: 'phones',
      query: '',
      maxPrice: 300_000,
    });
  });

  it('does not clear pending clarification for a category-rejected option', () => {
    expect(
      interpretFastCatalogIntent(
        [
          'Show Samsung phones under 500k',
          'More earbuds',
          'Earbuds under 20k without wireless',
          'Earbuds',
        ],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
  });

  it.each([
    'More options like iPhone 16',
    'More options affordable',
    'More options expensive',
    'More options storage',
  ])('does not turn a wrapped condition into a model query: %s', (request) => {
    expect(
      interpretFastCatalogIntent(
        ['Show Samsung phones under 500k', request],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'more-needs-search' });
  });
});
