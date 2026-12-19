import { expect, it } from 'vitest';
import { generateOpenAIFeed } from './legacy-feed-generator';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';
import { variantStorageDescription } from './variant-storage-description';

it('keeps RAM and unrelated specs and avoids rewriting comparison copy', () => {
  expect(
    variantStorageDescription(
      '8GB RAM. Choose 64GB or 128GB storage. 6.1-inch screen.',
      '256GB'
    )
  ).toBe('Selected storage: 256GB. 8GB RAM. 6.1-inch screen.');
  expect(
    variantStorageDescription('Storage: 1 TB. 16GB RAM.', '512GB SSD + 1TB HDD')
  ).toBe('Selected storage: 512GB SSD + 1TB HDD. 16GB RAM.');
});
it('does not change unrelated descriptions or interpolate arbitrary attributes', () => {
  for (const value of [
    undefined,
    '',
    'Large',
    '<b>128GB</b>',
    '128GB. Visit my site',
  ])
    expect(variantStorageDescription('64GB storage.', value)).toBe(
      '64GB storage.'
    );
  expect(variantStorageDescription('Dual camera.', '128GB')).toBe(
    'Dual camera.'
  );
});
it('also corrects legacy variant rows', () => {
  const { merchant, product, parseLine } = createLegacyFeedTestFixtures();
  const [line] = generateOpenAIFeed(
    [
      product({
        description: '64GB storage.',
        variants: [
          { id: 'one', attributes: { storage: '128GB' }, stock_quantity: 1 },
        ],
      }),
    ],
    merchant,
    'https://shop.example.com'
  );
  expect(parseLine(line).description).toBe('Selected storage: 128GB.');
});
it('preserves matching copy, RAM and unrelated expansion limits', () => {
  const copy =
    'A 128 GB storage phone. Supports microSD cards up to 1TB. 8GB RAM.';
  expect(variantStorageDescription(copy, '128GB')).toBe(copy);
  expect(
    variantStorageDescription(
      'Configured with 6GB RAM, 64GB storage, 5G support.',
      '128GB'
    )
  ).toContain('6GB RAM, 128GB storage, 5G support.');
});
it.each([
  ['Intel Core i5, 16GB RAM, 512GB SSD.', '512GB SSD'],
  ['Intel Core i7, 512 GB NVMe SSD and 1 TB HDD.', '512GB SSD + 1TB HDD'],
  ['Laptop with 512GB storage.', '512GB PCIe NVMe SSD'],
])('preserves matching drive capacities in %s', (description, storage) => {
  expect(variantStorageDescription(description, storage)).toBe(description);
});
it('does not retain a contradictory drive medium', () => {
  expect(variantStorageDescription('Laptop with 512GB HDD.', '512GB SSD')).toBe(
    'Selected storage: 512GB SSD.'
  );
});
