import { describe, expect, it } from 'vitest';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';
import { generateStableFeed } from './stable-feed-generator';

const { product, merchant, parseLine } = createLegacyFeedTestFixtures();
const base = product({ brand: 'Example' });
const generate = (items: (typeof base)[]) =>
  generateStableFeed(items, merchant, 'https://ogabassey.com', {}).map(
    parseLine
  );
describe('Ogabassey discovery upload', () => {
  it('uses stable item identity, NG market, real brand and plain descriptions', () => {
    expect(generate([base])[0]).toMatchObject({
      item_id: 'product-1',
      description: 'A strong phone',
      brand: 'Example',
      seller_name: 'Ogabassey',
      target_countries: ['NG'],
      store_country: 'NG',
      price: '50000.00 NGN',
      is_eligible_checkout: false,
      image_url: 'https://cdn.example.com/phone.jpg',
      url: expect.stringContaining('https://ogabassey.com/'),
    });
  });
  it('keeps different selectable variants even with identical SKUs and prices', () => {
    const variants = ['Red', 'Blue'].map((color) => ({
      id: color,
      sku: 'duplicate',
      attributes: { color, source_note: 'private' },
      condition: 'used',
    }));
    const rows = generate([{ ...base, variants }]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.item_id)).toEqual(['Red', 'Blue']);
    expect(rows[0]).toMatchObject({
      group_id: base.id,
      listing_has_variations: true,
      variant_dict: { color: 'Red', condition: 'used' },
      url: expect.stringContaining('variantId=Red'),
    });
    expect(JSON.stringify(rows)).not.toContain('private');
  });
  it('rejects missing brands, empty descriptions and non-NGN payouts', () => {
    expect(generate([product(), { ...base, description: '' }])).toEqual([]);
    expect(() =>
      generateStableFeed(
        [base],
        { ...merchant, payout_currency: 'USD' },
        'https://ogabassey.com',
        {}
      )
    ).toThrow();
  });
});
