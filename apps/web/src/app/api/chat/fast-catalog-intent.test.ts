import { describe, expect, it } from 'vitest';
import { interpretFastCatalogIntent } from './fast-catalog-intent';

const categories = [
  { id: 'phones', name: 'Smartphones', slug: 'smartphones' },
  { id: 'laptops', name: 'Laptops', slug: 'laptops' },
  { id: 'gaming', name: 'Gaming Accessories', slug: 'gaming-accessories' },
  { id: 'earbuds', name: 'Earbuds', slug: 'earbuds' },
];

describe('interpretFastCatalogIntent', () => {
  it('looks up products for alternative availability phrasing', () => {
    expect(
      interpretFastCatalogIntent(
        ['Have you got a Nintendo Switch?'],
        categories
      )
    ).toMatchObject({ kind: 'search', query: 'Nintendo Switch' });
  });

  it('does not search the product catalog for a return policy', () => {
    expect(
      interpretFastCatalogIntent(['Do you have a return policy?'], categories)
    ).toBeNull();
  });

  it.each([
    'How do I sell my iPhone?',
    'Can I carry my laptop through the airport?',
  ])('does not confuse a customer activity with a request to buy: %s', (question) => {
    expect(interpretFastCatalogIntent([question], categories)).toBeNull();
  });
  it('looks up an unlisted product when the customer asks whether the store has it', () => {
    expect(
      interpretFastCatalogIntent(['Do you have Nintendo Switch?'], categories)
    ).toMatchObject({ kind: 'search', query: 'Nintendo Switch' });
  });
  it('treats gaming phones as a phone category request, not a gaming-accessory search', () => {
    expect(
      interpretFastCatalogIntent(['Best gaming phones'], categories)
    ).toMatchObject({
      categoryId: 'phones',
      kind: 'search',
      query: '',
      wifiOnly: false,
    });
  });

  it('keeps the requested model and explicit budget', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show me iPhone 16 Pro under ₦500k'],
        categories
      )
    ).toMatchObject({
      categoryId: 'phones',
      kind: 'search',
      maxPrice: 500_000,
      query: 'iPhone 16 Pro',
    });
  });

  it('preserves an explicit Wi-Fi-only request but not a negated one', () => {
    expect(
      interpretFastCatalogIntent(['iPhone 16 Wi-Fi only'], categories)
    ).toMatchObject({ kind: 'search', wifiOnly: true });
    expect(
      interpretFastCatalogIntent(['iPhone 16 not Wi-Fi only'], categories)
    ).toMatchObject({ kind: 'search', wifiOnly: false });
  });

  it('does not silently drop Wi-Fi-only because of an unrelated negation', () => {
    expect(
      interpretFastCatalogIntent(['Wi-Fi only iPhone, no rush'], categories)
    ).toMatchObject({ kind: 'clarify', reason: 'options' });
    expect(
      interpretFastCatalogIntent(['iPhone 16 no Wi-Fi only'], categories)
    ).toMatchObject({ kind: 'search', wifiOnly: false, query: 'iPhone 16' });
  });

  it('does not intercept a payment or order request mentioning a phone', () => {
    expect(
      interpretFastCatalogIntent(['Cancel my iPhone order'], categories)
    ).toBeNull();
    expect(
      interpretFastCatalogIntent(['I paid for a phone'], categories)
    ).toBeNull();
  });

  it('leaves price negotiations and discount questions to the existing chat flow', () => {
    for (const message of [
      'What is your last price for iPhone 16?',
      'Can you reduce the price of iPhone 16 Pro?',
      'Do you offer a discount on AirPods?',
      'Can I pay in installments for a phone?',
      'What warranty comes with this phone?',
    ]) {
      expect(interpretFastCatalogIntent([message], categories)).toBeNull();
    }
  });

  it('uses the catalog for a direct best-price question', () => {
    expect(
      interpretFastCatalogIntent(
        ['What is the best price for iPhone 16?'],
        categories
      )
    ).toMatchObject({ kind: 'search', query: 'iPhone 16' });
  });

  it('asks for clarification instead of dropping an unparseable budget', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show me a phone within my budget'],
        categories
      )
    ).toMatchObject({ kind: 'clarify' });
  });

  it.each([
    'Show me a phone within my budget',
    'What phones can I get with my budget?',
  ])('uses the earlier ceiling for %s', (followUp) => {
    expect(
      interpretFastCatalogIntent(
        ['Show me phones under ₦400,000', followUp],
        categories
      )
    ).toMatchObject({ kind: 'search', query: '', maxPrice: 400_000 });
  });

  it('uses the previous shopping request when a customer follows up with a budget', () => {
    expect(
      interpretFastCatalogIntent(['Show me laptops', 'Under 500k'], categories)
    ).toMatchObject({
      categoryId: 'laptops',
      kind: 'search',
      maxPrice: 500_000,
    });
  });

  it('uses a previously named product for a price follow-up', () => {
    expect(
      interpretFastCatalogIntent(
        ['iPhone 16 Pro', 'How much is it?'],
        categories
      )
    ).toMatchObject({
      kind: 'search',
      query: 'iPhone 16 Pro',
      categoryId: 'phones',
    });
  });

  it.each([
    'What is the price?',
    "What's the cost?",
    'Price?',
  ])('uses the previous named product for a short price follow-up: %s', (followUp) => {
    expect(
      interpretFastCatalogIntent(['Show me iPhone 16', followUp], categories)
    ).toMatchObject({ kind: 'search', query: 'iPhone 16' });
  });

  it('asks which product a short price follow-up means after a broad search', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show me phones', 'What is the price?'],
        categories
      )
    ).toMatchObject({ kind: 'clarify', reason: 'product' });
  });

  it('keeps the accessory in a short price follow-up', () => {
    expect(
      interpretFastCatalogIntent(['Show me a charger', 'Price?'], categories)
    ).toMatchObject({ kind: 'search', query: 'charger', isAccessory: true });
  });

  it('leaves an ungrounded or purchase follow-up to the existing chat flow', () => {
    expect(
      interpretFastCatalogIntent(['How much is it?'], categories)
    ).toBeNull();
    expect(
      interpretFastCatalogIntent(['iPhone 16', 'I want to buy it'], categories)
    ).toBeNull();
  });

  it('asks which product a price follow-up means after a broad search', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show me phones', 'How much is it?'],
        categories
      )
    ).toMatchObject({ kind: 'clarify', reason: 'product' });
  });

  it('does not leave an earlier budget in a follow-up model search', () => {
    expect(
      interpretFastCatalogIntent(
        ['iPhone 16 under 900k', 'Under 500k'],
        categories
      )
    ).toMatchObject({ kind: 'search', query: 'iPhone 16', maxPrice: 500_000 });
  });

  it('does not silently ignore a minimum or price range', () => {
    expect(
      interpretFastCatalogIntent(['Phones between 200k and 500k'], categories)
    ).toMatchObject({ kind: 'clarify' });
    expect(
      interpretFastCatalogIntent(['Phones over 200k'], categories)
    ).toMatchObject({ kind: 'clarify' });
  });

  it('does not silently ignore condition, storage, colour, or SIM preferences', () => {
    for (const message of [
      'Show me used phones',
      'iPhone 16 with 256GB',
      'Show me a blue phone',
      'iPhone with physical SIM',
      'a phone with 8GB RAM',
    ]) {
      expect(interpretFastCatalogIntent([message], categories)).toMatchObject({
        kind: 'clarify',
        reason: 'options',
      });
    }
  });

  it('recognizes plural device names with budget limits in preflight and full search', () => {
    expect(
      interpretFastCatalogIntent(['macbooks below 2m'], [], 'NGN', {
        categoriesLoaded: false,
      })
    ).toMatchObject({
      kind: 'search',
      query: 'MacBook',
      maxPrice: 2_000_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(['macbooks below 2m'], categories, 'NGN')
    ).toMatchObject({
      kind: 'search',
      categoryId: 'laptops',
      query: 'MacBook',
      maxPrice: 2_000_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(['ipads under 1m'], categories, 'NGN')
    ).toMatchObject({
      kind: 'search',
      query: 'iPad',
      maxPrice: 1_000_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(['notebooks under 800k'], categories, 'NGN')
    ).toMatchObject({
      kind: 'search',
      categoryId: 'laptops',
      query: '',
      maxPrice: 800_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(['pixels below 1m'], [], 'NGN', {
        categoriesLoaded: false,
      })
    ).toMatchObject({
      kind: 'search',
      query: 'Pixel',
      maxPrice: 1_000_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(['pixels below 1m'], categories, 'NGN')
    ).toMatchObject({
      kind: 'search',
      query: 'Pixel',
      maxPrice: 1_000_000,
      exclusiveMaxPrice: true,
    });

    expect(
      interpretFastCatalogIntent(
        ['How many pixels are in a 4K image?'],
        categories,
        'NGN'
      )
    ).toBeNull();
  });
});

it('binds a capacity only when the whole remaining catalogue request is that option', async () => {
  const { catalogSearchTerms } = await import('./fast-catalog-intent');
  expect(catalogSearchTerms('Actually I need 512GB')).toBe('512GB');
  expect(catalogSearchTerms('My username is 512GB')).not.toBe('512GB');
});

it('keeps the brand independent of the category in catalogue operands', async () => {
  const { catalogSearchTerms } = await import('./fast-catalog-intent');
  expect(catalogSearchTerms('Which laptop should I buy?')).toBe('');
  expect(catalogSearchTerms('Which Dell laptop should I buy?')).toBe('Dell');
  expect(catalogSearchTerms('Which Dell laptop should I buy?', true)).toBe(
    'Dell laptop'
  );
});
