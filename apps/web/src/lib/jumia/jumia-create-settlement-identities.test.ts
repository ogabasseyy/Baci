import { describe, expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import {
  catalog,
  feed,
  fixture,
  id,
  work,
} from './jumia-create-settlement.test-fixtures';

describe('protected creation identity fencing', () => {
  it.each([
    'same',
    'different-sku',
    'different-id',
  ])('cross-checks a %s prior-sibling identity in a later exact GET', async (kind) => {
    const original = work();
    const second = catalog({ match: true, second: true, variationId: id(12) });
    const body = second.body as { products: (typeof retrievedProduct)[] };
    body.products[0].variations.push({
      ...retrievedProduct.variations[0],
      id: kind === 'different-id' ? id(13) : id(10),
      sellerSku:
        kind === 'different-sku' ? 'unrelated' : original.items[0].sellerSku,
    });
    const f = fixture(original, [
      feed(['COMPLETED', 'COMPLETED']),
      catalog({ match: true }),
      second,
    ]);

    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        kind === 'same'
          ? { kind: 'created', variationId: id(10) }
          : { kind: 'unresolved', reason: 'catalog-conflict' },
        { kind: 'created', variationId: id(12) },
      ],
    });
  });

  it.each([
    { conflict: 'variation', exactFirst: false },
    { conflict: 'variation', exactFirst: true },
    { conflict: 'product', exactFirst: false },
    { conflict: 'product', exactFirst: true },
  ])('rejects reused $conflict identity across pages (exact first: $exactFirst)', async ({
    conflict,
    exactFirst,
  }) => {
    const unrelated = {
      unrelatedSku: 'not-the-exact-sku',
      productId: conflict === 'product' ? id(9) : id(12),
      variationId: conflict === 'variation' ? id(10) : id(13),
      wrongParent: true,
    };
    const match = { match: true };
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      catalog({ ...(exactFirst ? match : unrelated), token: ' next/+ ' }),
      catalog(exactFirst ? unrelated : match),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'unresolved', reason: 'catalog-conflict' },
        { kind: 'rejected' },
      ],
    });
  });

  it('does not credit more than one SKU for mixed-case spellings of the same variation UUID', async () => {
    const variationId = 'abcdabcd-abcd-4bcd-8bcd-abcdabcdabcd';
    const f = fixture(work(), [
      feed(['COMPLETED', 'COMPLETED']),
      catalog({ match: true, variationId }),
      catalog({
        match: true,
        second: true,
        variationId: variationId.toUpperCase(),
      }),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'created', variationId },
        { kind: 'unresolved', reason: 'catalog-invalid' },
      ],
    });
  });

  it('settles an exact variation string within the full immutable wire byte limit', async () => {
    const variation = 'é'.repeat(1_024);
    const original = work();
    original.items[0].variation = variation;
    const f = fixture(original, [
      feed(['COMPLETED', 'FAILED']),
      catalog({ match: true, variationText: variation }),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'created' }, { kind: 'rejected' }],
    });
  });

  it('keeps a candidate unresolved if the cumulative scan identity budget cannot cover the final page', async () => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      catalog({ match: true, token: 'next', additionalVariations: 255 }),
      catalog({
        unrelatedSku: 'unrelated',
        productId: id(12),
        variationId: id(13),
        additionalVariations: 256,
        additionalVariationOffset: 255,
      }),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({ seenProductIds: [id(9)] });
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'unresolved', reason: 'catalog-incomplete' },
        { kind: 'rejected' },
      ],
    });
  });

  it('starts a new identity witness only after an exhausted scan without a match', async () => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      catalog({
        unrelatedSku: 'unrelated',
        productId: id(12),
        variationId: id(13),
        token: 'next',
      }),
      catalog(),
      catalog({ match: true }),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      seenProductIds: [id(12)],
      seenVariationIds: [id(13)],
      tokens: ['next'],
    });
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      seenProductIds: [],
      seenVariationIds: [],
      tokens: [],
      spent: 2,
    });
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'created' }, { kind: 'rejected' }],
    });
  });
});
