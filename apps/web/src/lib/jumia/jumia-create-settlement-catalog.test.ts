import { expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import {
  catalog,
  feed,
  fixture,
  id,
  work,
} from './jumia-create-settlement.test-fixtures';

const arrangements = [false, true].flatMap((heldFirst) =>
  [false, true].map((witnessFirst) => ({ heldFirst, witnessFirst }))
);

it.each(
  arrangements.flatMap((arrangement) =>
    (
      [
        'different-sku',
        'different-id',
        'repeat',
        'duplicate-id',
        'malformed',
      ] as const
    ).map((kind) => ({ ...arrangement, kind }))
  )
)('checks $kind when held scan first=$heldFirst and witness first=$witnessFirst', async ({
  heldFirst,
  witnessFirst,
  kind,
}) => {
  const original = work();
  const skuA = original.items[0].sellerSku;
  const held = catalog({
    match: true,
    second: true,
    variationId: kind === 'duplicate-id' ? id(10) : id(12),
    wrongClient: true,
  });
  const body = held.body as { products: (typeof retrievedProduct)[] };
  const variations = body.products[0].variations;
  const witness = {
    ...retrievedProduct.variations[0],
    id: kind === 'different-id' ? id(13) : id(10),
    sellerSku: kind === 'different-sku' || kind === 'malformed' ? 'X' : skuA,
  };
  if (witnessFirst) variations.unshift(witness);
  else variations.push(witness);
  if (kind === 'malformed')
    variations.push({ ...witness, id: 'no-canonical-variation-id' });

  if (heldFirst) original.items.reverse();
  const exact = catalog({ match: true });
  const scans = heldFirst ? [held, exact] : [exact, held];
  const f = fixture(original, [feed(['COMPLETED', 'COMPLETED']), ...scans]);

  expect(await f.step()).toBe('progressed');
  expect(await f.step()).toBe('progressed');
  expect(await f.step()).toBe('finished');
  expect(f.checkpoint()).toMatchObject({
    rows: original.items.map(({ sellerSku }) =>
      sellerSku === skuA && (kind === 'repeat' || kind === 'malformed')
        ? { kind: 'created', sellerSku, variationId: id(10) }
        : {
            kind: 'unresolved',
            sellerSku,
            reason:
              kind === 'malformed' ? 'catalog-invalid' : 'catalog-conflict',
          }
    ),
  });
});

it.each([
  false,
  true,
])('does not trust a partial identity census when a page is over the hard bound (witness first: %s)', async (witnessFirst) => {
  const original = work();
  const held = catalog({
    match: true,
    second: true,
    variationId: id(12),
    wrongClient: true,
    additionalVariations: 511,
  });
  const body = held.body as { products: (typeof retrievedProduct)[] };
  const witness = {
    ...retrievedProduct.variations[0],
    id: id(10),
    sellerSku: 'X',
  };
  if (witnessFirst) body.products[0].variations.unshift(witness);
  else body.products[0].variations.push(witness);
  const f = fixture(original, [
    feed(['COMPLETED', 'COMPLETED']),
    catalog({ match: true }),
    held,
  ]);
  expect(await f.step()).toBe('progressed');
  expect(await f.step()).toBe('progressed');
  expect(await f.step()).toBe('finished');
  expect(f.checkpoint()).toMatchObject({
    rows: [
      {
        kind: 'created',
        sellerSku: original.items[0].sellerSku,
        variationId: id(10),
      },
      { kind: 'unresolved', reason: 'catalog-incomplete' },
    ],
  });
});
