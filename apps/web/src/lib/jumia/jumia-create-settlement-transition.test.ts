import { describe, expect, it } from 'vitest';
import {
  type JumiaCreateCatalogCheckpoint,
  type JumiaCreateSettlementWork,
  MAX_CREATE_CATALOG_READS,
  MAX_CREATE_FEED_READS,
  MAX_CREATE_WITNESSES,
} from '@/schemas/jumia/create-settlement-work';
import {
  catalog,
  feed,
  id,
  work,
} from './jumia-create-settlement.test-fixtures';
import { decideCreateSettlement } from './jumia-create-settlement-transition';
import { createSellerSkuHash } from './jumia-create-settlement-witnesses';

function catalogWork(spent: number): JumiaCreateSettlementWork & {
  checkpoint: JumiaCreateCatalogCheckpoint;
} {
  const original = work();
  const [first, second] = original.items;
  return {
    ...original,
    checkpoint: {
      stage: 'catalog',
      revision: spent + 2,
      spent,
      candidate: null,
      tokens: [],
      seenProductIds: [],
      seenVariationIds: [],
      witnesses: [],
      rows: [
        {
          kind: 'pending',
          itemId: first.itemId,
          sellerSku: first.sellerSku,
          feedProductId: id(9),
        },
        {
          kind: 'rejected',
          itemId: second.itemId,
          sellerSku: second.sellerSku,
        },
      ],
    },
  };
}

describe('decideCreateSettlement', () => {
  it('records an invalid feed observation below the read limit and holds every item at the limit', () => {
    const original = work();
    const spent = MAX_CREATE_FEED_READS - 1;
    const checkpoint = {
      stage: 'feed',
      revision: 2 * spent - 1,
      spent,
      issue: null,
    } as const;
    const wrongReceipt = feed(['COMPLETED', 'FAILED'], { feedSid: id(19) });

    expect(
      decideCreateSettlement({ ...original, checkpoint }, wrongReceipt)
    ).toEqual({
      checkpoint: {
        ...checkpoint,
        revision: checkpoint.revision + 1,
        issue: 'feed-invalid',
      },
    });
    expect(
      decideCreateSettlement(
        {
          ...original,
          checkpoint: {
            ...checkpoint,
            spent: MAX_CREATE_FEED_READS,
            revision: 2 * MAX_CREATE_FEED_READS - 1,
          },
        },
        wrongReceipt
      )
    ).toEqual({
      checkpoint: {
        stage: 'finished',
        revision: 2 * MAX_CREATE_FEED_READS,
        rows: original.items.map(({ itemId, sellerSku }) => ({
          kind: 'unresolved',
          itemId,
          sellerSku,
          feedProductId: null,
          reason: 'feed-invalid',
        })),
      },
    });
  });

  it.each([
    [null, 'read-budget'],
    ['feed-not-terminal', 'feed-not-terminal'],
  ] as const)('finishes an exhausted feed with no reading and a stored issue of %s', (issue, reason) => {
    const original = work();
    const decision = decideCreateSettlement({
      ...original,
      checkpoint: {
        stage: 'feed',
        revision: 5,
        spent: MAX_CREATE_FEED_READS,
        issue,
      },
    });
    expect(decision).toEqual({
      checkpoint: {
        stage: 'finished',
        revision: 6,
        rows: original.items.map(({ itemId, sellerSku }) => ({
          kind: 'unresolved',
          itemId,
          sellerSku,
          reason,
          feedProductId: null,
        })),
      },
    });
    if (!decision) throw new Error('Expected a finished checkpoint');
    expect(
      decideCreateSettlement({ ...original, checkpoint: decision.checkpoint })
    ).toBeNull();
  });

  it('retains the exact catalog cursor and candidate after a transient failure only while reads remain', () => {
    const original = catalogWork(MAX_CREATE_CATALOG_READS - 1);
    const candidate = { productId: id(9), variationId: id(10) };
    const checkpoint = {
      ...original.checkpoint,
      candidate,
      tokens: [' cursor/+ '],
      seenProductIds: [candidate.productId],
      seenVariationIds: [candidate.variationId],
      witnesses: [
        {
          ...candidate,
          sellerSkuSha256: createSellerSkuHash(original.items[0].sellerSku),
        },
      ],
    };
    const unavailable = { ...catalog(), status: 503 };

    expect(
      decideCreateSettlement({ ...original, checkpoint }, unavailable)
    ).toEqual({
      checkpoint: { ...checkpoint, revision: checkpoint.revision + 1 },
    });
    expect(
      decideCreateSettlement(
        {
          ...original,
          checkpoint: {
            ...checkpoint,
            spent: MAX_CREATE_CATALOG_READS,
            revision: checkpoint.revision + 2,
          },
        },
        unavailable
      )
    ).toEqual({
      checkpoint: {
        stage: 'finished',
        revision: checkpoint.revision + 3,
        rows: [
          {
            ...checkpoint.rows[0],
            kind: 'unresolved',
            reason: 'catalog-unavailable',
          },
          checkpoint.rows[1],
        ],
      },
    });
  });

  it.each([
    ['without a reading', undefined, 'read-budget'],
    ['with an empty final page', catalog(), 'not-found'],
    [
      'with an unfinished scan',
      catalog({ match: true, token: 'next' }),
      'catalog-incomplete',
    ],
  ] as const)('holds the pending catalog item at the read limit %s', (_label, reading, reason) => {
    const original = catalogWork(MAX_CREATE_CATALOG_READS);
    const result = decideCreateSettlement(original, reading);
    expect(result?.checkpoint).toEqual({
      stage: 'finished',
      revision: original.checkpoint.revision + 1,
      rows: [
        { ...original.checkpoint.rows[0], kind: 'unresolved', reason },
        original.checkpoint.rows[1],
      ],
    });
    if (reading) expect(result?.evidence?.kind).toBe('catalog');
    else expect(result?.evidence).toBeUndefined();
  });

  it('retains the held census without crediting a matching SKU under a conflicting product ID', () => {
    const original = catalogWork(1);
    const productId = id(12);
    const result = decideCreateSettlement(
      original,
      catalog({ match: true, productId })
    );
    expect(result).toEqual({
      checkpoint: {
        stage: 'finished',
        revision: original.checkpoint.revision + 1,
        rows: [
          {
            ...original.checkpoint.rows[0],
            kind: 'unresolved',
            reason: 'catalog-conflict',
          },
          original.checkpoint.rows[1],
        ],
      },
      evidence: {
        kind: 'catalog-hold',
        shopId: original.scope.shopId,
        reason: 'catalog-conflict',
        productIds: [productId],
        witnesses: [
          {
            productId,
            variationId: id(10),
            sellerSkuSha256: createSellerSkuHash(original.items[0].sellerSku),
          },
        ],
      },
    });
  });

  it.each([
    MAX_CREATE_WITNESSES - 1,
    MAX_CREATE_WITNESSES,
  ])('advances only if a new witness fits alongside %s existing witnesses', (count) => {
    const original = catalogWork(4);
    const { checkpoint } = original;
    checkpoint.witnesses = Array.from({ length: count }, (_, index) => ({
      productId: id(13),
      variationId: id(index + 100),
      sellerSkuSha256: createSellerSkuHash(`other-${index}`),
    }));
    const result = decideCreateSettlement(original, catalog({ match: true }));
    const { itemId, sellerSku } = original.items[0];

    expect(result?.checkpoint).toEqual({
      stage: 'finished',
      revision: checkpoint.revision + 1,
      rows: [
        count < MAX_CREATE_WITNESSES
          ? {
              kind: 'created',
              itemId,
              sellerSku,
              productId: id(9),
              variationId: id(10),
            }
          : {
              kind: 'unresolved',
              itemId,
              sellerSku,
              reason: 'catalog-incomplete',
              feedProductId: id(9),
            },
        checkpoint.rows[1],
      ],
    });
    expect(result?.evidence?.kind).toBe('catalog');
  });
});
