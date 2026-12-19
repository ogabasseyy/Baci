import { expect, it } from 'vitest';
import { generateOpenAIFeed } from './legacy-feed-generator';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';
import { variantStorageDescription } from './variant-storage-description';

it('uses structured options regardless of how the parent describes storage', () => {
  const variant = {
    id: 'v',
    attributes: {
      Storage: '512GB SSD',
      processor: 'Intel Core i5',
      ram_options: '16GB',
      color: 'Black',
      cost: 'secret',
    },
  };
  for (const copy of [
    'Intel Core i5, 16GB RAM, 512GB SSD.',
    'Other size in another language',
    '64GB storage.',
  ]) {
    expect(variantStorageDescription(copy, { name: 'Laptop' }, variant)).toBe(
      'Laptop with 512GB SSD storage. Processor: Intel Core i5. RAM: 16GB. Colour: Black.'
    );
  }
});
it('preserves dual drives, strips markup and does not borrow a parent specification', () => {
  expect(
    variantStorageDescription(
      '64GB storage. 16GB RAM.',
      { name: 'Notebook' },
      {
        id: 'v',
        attributes: { storage_capacity: '<b>512GB SSD + 1TB HDD</b>' },
      }
    )
  ).toBe('Notebook with 512GB SSD + 1TB HDD storage.');
});
it('preserves parent copy when no storage option is selected', () => {
  const options: Record<string, string>[] = [
    { color: 'Red' },
    { storage: ' ' },
    { size: '64GB' },
  ];
  for (const attributes of options)
    expect(
      variantStorageDescription(
        'Original.',
        { name: 'Phone' },
        { id: 'v', attributes }
      )
    ).toBe('Original.');
  expect(variantStorageDescription('Original.', { name: 'Phone' })).toBe(
    'Original.'
  );
});
it('also emits structured descriptions for legacy variant rows', () => {
  const { merchant, product, parseLine } = createLegacyFeedTestFixtures();
  const [line] = generateOpenAIFeed(
    [
      product({
        description: '64GB storage.',
        variants: [
          {
            id: 'one',
            attributes: { storage_capacity: '128GB' },
            stock_quantity: 1,
          },
        ],
      }),
    ],
    merchant,
    'https://shop.example.com'
  );
  expect(parseLine(line).description).toBe('Test Phone with 128GB storage.');
});
it('prioritizes selected hardware and avoids defaults when another variant defines an axis', () => {
  const one = {
    id: 'one',
    attributes: { storage: '1TB', processor: 'M4', ram_options: '16GB' },
  };
  const two = { id: 'two', attributes: { storage: '512GB' } };
  const item = {
    name: 'Notebook',
    category: 'Laptops',
    variants: [one, two],
    product_key_specs: { chipset: 'M2', ram_gb: 8, main_camera_mp: -1 },
  };
  expect(variantStorageDescription('parent', item, one)).toBe(
    'Notebook with 1TB storage. Processor: M4. RAM: 16GB.'
  );
  expect(variantStorageDescription('parent', item, two)).toBe(
    'Notebook with 512GB storage.'
  );
});
it('includes selected memory and display aliases over model defaults', () => {
  const variant = {
    id: 'v',
    attributes: { storage: '512GB', memory: '16GB', display: '15.6-inch FHD' },
  };
  expect(
    variantStorageDescription(
      'parent',
      {
        name: 'Laptop',
        variants: [variant],
        product_key_specs: { ram_gb: 8, screen_size_inches: 13 },
      },
      variant
    )
  ).toBe('Laptop with 512GB storage. RAM: 16GB. Display: 15.6-inch FHD.');
});
