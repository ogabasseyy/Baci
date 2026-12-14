import { expect, it } from 'vitest';
import { buildBrilStashCatalogue } from './build-catalogue';
import { catalogueFixture } from './build-catalogue.test-fixture';

const { base, context } = catalogueFixture;

function project(
  specifications: string | null,
  boxContents: string | null = null,
  warranty: string | null = null
) {
  return buildBrilStashCatalogue(
    context,
    [
      {
        ...base,
        kind: 'variant',
        id: 'phone',
        condition: 'new',
        productUrl: 'https://shop.example.invalid/products/phone',
        approvedFacts: { specifications, boxContents, warranty },
        inventory: { kind: 'on-demand', units: 100 },
      },
    ],
    new Map([['variant:phone', 'listing-phone']]),
    new Map([['phones', 'Phones']])
  );
}

it('includes condition and approved specifications without other claims', () => {
  expect(project('8GB RAM, 128GB storage').products[0]?.description).toBe(
    'Condition: New. Specifications: 8GB RAM, 128GB storage.'
  );
});

it('omits the description when all sections are explicitly withheld', () => {
  const { products } = project(null);
  expect(products).toHaveLength(1);
  expect(products[0]).not.toHaveProperty('description');
});

it.each([
  [
    '128GB',
    null,
    '30 days',
    'Condition: New. Specifications: 128GB. Warranty: 30 days.',
  ],
  [null, 'Cable', null, 'Condition: New. Box contents: Cable.'],
  [null, null, '30 days', 'Condition: New. Warranty: 30 days.'],
] as const)('renders the approved sections in order for %s, %s, %s', (spec, box, warranty, expected) => {
  expect(project(spec, box, warranty).products[0]?.description).toBe(expected);
});
