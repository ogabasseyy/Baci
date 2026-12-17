import { expect, it } from 'vitest';
import { generateBusinessHubFeed } from './business-hub-feed';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';

const { merchant, product, parseLine } = createLegacyFeedTestFixtures();
const base = 'https://shop.example.com';
const shop = { ...merchant, country: 'NG' };
const phone = product({ brand: 'Acme' });
it('rejects incomplete rows or unresolved markets', () => {
  expect(generateBusinessHubFeed([phone], merchant, base)).toEqual([]);
  expect(
    generateBusinessHubFeed(
      [
        { ...phone, brand: '' },
        { ...phone, price: 1.001 },
      ],
      shop,
      base
    )
  ).toEqual([]);
});
it('uses currency precision and actual stock without enabling unconfirmed discovery', () => {
  const lines = generateBusinessHubFeed(
    [
      { ...phone, price: 100, stock: 0, manage_stock: true },
      { ...phone, id: 'fraction', price: 1.5 },
    ],
    { ...shop, country: 'JP', payout_currency: 'JPY' },
    base
  );
  expect(lines).toHaveLength(1);
  expect(parseLine(lines[0])).toMatchObject({
    price: '100 JPY',
    availability: 'out_of_stock',
    store_country: 'JP',
    target_countries: ['JP'],
    is_eligible_search: false,
  });
});
it('normalizes public variant options without leaking other attributes', () => {
  const rows = generateBusinessHubFeed(
    [
      {
        ...phone,
        variants: [
          {
            id: 'v',
            attributes: { Color: ' Blue ', cost: 'secret' },
            stock_quantity: 4,
          },
        ],
      },
    ],
    shop,
    base
  );
  expect(parseLine(rows[0])).toMatchObject({
    variant_dict: { color: 'Blue' },
    group_id: phone.id,
    item_id: 'v',
    availability: 'in_stock',
    price: '50000.00 NGN',
  });
});
