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
    expect(variantStorageDescription(copy, 'Laptop', variant)).toBe(
      'Laptop with 512GB SSD storage. Processor: Intel Core i5. RAM: 16GB. Colour: Black.'
    );
  }
});
it('preserves dual drives, strips markup and does not borrow a parent specification', () => {
  expect(
    variantStorageDescription('64GB storage. 16GB RAM.', 'Notebook', {
      id: 'v',
      attributes: { storage_capacity: '<b>512GB SSD + 1TB HDD</b>' },
    })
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
      variantStorageDescription('Original.', 'Phone', { id: 'v', attributes })
    ).toBe('Original.');
  expect(variantStorageDescription('Original.', 'Phone')).toBe('Original.');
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
