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
it('keeps equivalent storefront option aliases in the same group', () => {
  const rows = generateBusinessHubFeed(
    [
      {
        ...phone,
        variants: [
          {
            id: '1',
            attributes: { Colour: 'Red', 'SIM Type': 'Dual', color_hex: 'fff' },
          },
          { id: '2', attributes: { Color: 'Red', simType: 'Single' } },
        ],
      },
    ],
    shop,
    base
  );
  expect(rows.map((line) => parseLine(line).variant_dict)).toEqual([
    { color: 'Red', sim_type: 'Dual' },
    { color: 'Red', sim_type: 'Single' },
  ]);
});
it.each([
  null,
  undefined,
  true,
])('matches storefront stock tracking for %s', (manage_stock) => {
  const item = {
    ...phone,
    stock: 0,
    manage_stock,
    inventory_tracking_policy: 'off',
  };
  const rows = generateBusinessHubFeed(
    [
      item,
      {
        ...item,
        id: 'parent',
        variants: [{ id: 'v', attributes: { size: 'M' }, stock_quantity: 0 }],
      },
    ],
    shop,
    base
  );
  const expected = manage_stock ? 'out_of_stock' : 'in_stock';
  expect(rows.map((line) => parseLine(line).availability)).toEqual([
    expected,
    expected,
  ]);
});
it('keeps storage and RAM aliases equivalent to canonical axes', () => {
  function rows(storage: string, ram: string) {
    return generateBusinessHubFeed(
      [
        {
          ...phone,
          variants: ['128GB', '256GB'].map((size, i) => ({
            id: String(i),
            attributes: { [storage]: size, [ram]: '8GB', cost: 'secret' },
          })),
        },
      ],
      shop,
      base
    );
  }
  const canonical = rows('storage', 'ram');
  expect(canonical).toHaveLength(2);
  expect(rows('storage_capacity', 'ram_options')).toEqual(canonical);
});
it('uses the selected capacity before group normalization for each merchant', () => {
  const model = {
    ...phone,
    description: 'A phone with 64GB storage. Includes a charger.',
    variants: [
      { id: 'one', attributes: { Storage: '128GB' }, stock_quantity: 1 },
      { id: 'two', attributes: { Storage: '256GB' }, stock_quantity: 1 },
    ],
  };
  const rows = generateBusinessHubFeed([model], shop, base).map((line) =>
    parseLine(line)
  );
  expect(rows.map((row) => row.description)).toEqual([
    'Test Phone with 128GB storage.',
    'Test Phone with 256GB storage.',
  ]);
  expect(model.description).toContain('64GB');
});
it('uses shared model specs but never substitutes parent storage or a sibling option', () => {
  const model = {
    ...phone,
    name: 'iPhone 12',
    category: 'Smartphones',
    description: '64GB storage.',
    product_key_specs: {
      storage_gb: 64,
      ram_gb: 4,
      chipset: 'A14 Bionic',
      screen_size_inches: 6.1,
      main_camera_mp: 12,
    },
    variants: [
      { id: 'one', attributes: { storage: '128GB' }, stock_quantity: 1 },
    ],
  };
  const [row] = generateBusinessHubFeed([model], shop, base);
  expect(parseLine(row).description).toBe(
    'iPhone 12 with 128GB storage. Processor: A14 Bionic. RAM: 4GB. Display: 6.1 inches. Main camera: 12MP.'
  );
});
