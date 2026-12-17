import { describe, expect, it } from 'vitest';
import {
  canonicalCreateProviderId,
  createSettlementWorkSchema,
} from './create-settlement-work';

function id(n: number) {
  return `abcdef01-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

const first = {
  itemId: id(11),
  sellerSku: ' SKU/+&=? Exact ',
  parentSku: 'synthetic-parent',
  variation: 'Blue',
};
const second = { ...first, itemId: id(12), sellerSku: 'Synthetic SKU 2' };
const feed = { stage: 'feed', revision: 0, spent: 0, issue: null };
const work = {
  scope: {
    merchantId: id(1),
    integrationId: id(2),
    authorizationId: id(3),
    grantRevision: '7',
    environment: 'staging',
    shopId: id(4),
    businessClientCode: 'synthetic-ng',
    countryCode: 'NG',
    localCurrency: 'NGN',
  },
  batchId: id(5),
  epochId: id(6),
  feedGroupId: id(7),
  attemptId: id(8),
  feedId: id(9),
  generation: '1',
  expiresAt: 1_800_000_000_000,
  items: [first, second],
  checkpoint: feed,
};
const candidate = { productId: id(13), variationId: id(14) };
const pending = {
  kind: 'pending',
  itemId: second.itemId,
  sellerSku: second.sellerSku,
  feedProductId: null,
};
const matched = {
  kind: 'matched',
  itemId: first.itemId,
  sellerSku: first.sellerSku,
  feedProductId: candidate.productId,
  ...candidate,
};
const catalog = {
  stage: 'catalog',
  revision: 4,
  spent: 1,
  tokens: [' next/+&=? cursor '],
  candidate,
  seenProductIds: [candidate.productId],
  seenVariationIds: [candidate.variationId],
  witnesses: [{ ...candidate, sellerSkuSha256: 'ab'.repeat(32) }],
  rows: [matched, pending],
};
const finished = {
  stage: 'finished',
  revision: 5,
  rows: [
    {
      kind: 'created',
      itemId: first.itemId,
      sellerSku: first.sellerSku,
      ...candidate,
    },
    { ...pending, kind: 'unresolved', reason: 'not-found' },
  ],
};

describe('canonicalCreateProviderId', () => {
  it('preserves the canonical provider UUID as received', () => {
    expect(canonicalCreateProviderId.parse(candidate.productId)).toBe(
      candidate.productId
    );
  });

  it.each([
    ['uppercase UUID', candidate.productId.toUpperCase()],
    ['extra whitespace', ` ${candidate.productId}`],
    ['unsupported UUID version', 'abcdef01-0000-9000-8000-000000000001'],
    ['invalid UUID variant', 'abcdef01-0000-4000-7000-000000000001'],
  ])('rejects %s', (_, value) => {
    expect(canonicalCreateProviderId.safeParse(value).success).toBe(false);
  });
});

describe('createSettlementWorkSchema', () => {
  it.each([
    feed,
    catalog,
    finished,
  ])('preserves valid $stage work without normalizing wire fields', (checkpoint) => {
    const input = { ...work, checkpoint };
    expect(createSettlementWorkSchema.parse(input)).toEqual(input);
  });

  it.each([
    ['a malformed feed identity', { ...work, feedId: 'not-a-uuid' }],
    ['a leading zero on generation', { ...work, generation: '01' }],
    ['a 20-digit generation', { ...work, generation: '1'.repeat(20) }],
    [
      'a reserved business client code',
      { ...work, scope: { ...work.scope, businessClientCode: 'OAuth' } },
    ],
    [
      'duplicate item IDs',
      { ...work, items: [first, { ...second, itemId: first.itemId }] },
    ],
    [
      'duplicate seller SKUs',
      { ...work, items: [first, { ...second, sellerSku: first.sellerSku }] },
    ],
    ['an empty item list', { ...work, items: [] }],
    ['an unexpected work field', { ...work, providerPayload: {} }],
  ])('rejects %s', (_, input) => {
    expect(createSettlementWorkSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    ['an unknown stage', { ...feed, stage: 'unknown' }],
    ['catalog fields on feed', { ...feed, rows: [matched, pending] }],
    ['a feed read without a revision', { ...feed, spent: 1 }],
    [
      'a missing finished row',
      { ...finished, rows: finished.rows.slice(0, 1) },
    ],
    ['reordered catalog rows', { ...catalog, rows: [pending, matched] }],
    [
      'a mismatched seller SKU',
      { ...catalog, rows: [matched, { ...pending, sellerSku: 'different' }] },
    ],
    [
      'a pending row on finished',
      { ...finished, rows: [finished.rows[0], pending] },
    ],
    [
      'a created row on catalog',
      { ...catalog, rows: [finished.rows[0], pending] },
    ],
    [
      'a candidate not seen in the scan',
      { ...catalog, candidate: { ...candidate, productId: id(15) } },
    ],
    [
      'an uppercase provider ID in a row',
      {
        ...catalog,
        rows: [
          { ...matched, variationId: candidate.variationId.toUpperCase() },
          pending,
        ],
      },
    ],
    [
      'duplicate catalog cursors',
      { ...catalog, spent: 2, tokens: ['next', 'next'] },
    ],
    ['more cursors than reads', { ...catalog, spent: 0 }],
  ])('rejects %s', (_, checkpoint) => {
    expect(
      createSettlementWorkSchema.safeParse({ ...work, checkpoint }).success
    ).toBe(false);
  });

  it.each([
    ['seller SKU', 'sellerSku', 512],
    ['parent SKU', 'parentSku', 512],
    ['variation', 'variation', 2048],
  ] as const)('checks the %s UTF-8 byte budget', (_, field, limit) => {
    const exact = 'é'.repeat(limit / 2);
    const input = (value: string) => ({
      ...work,
      items: [{ ...first, [field]: value }, second],
    });

    expect(createSettlementWorkSchema.parse(input(exact))).toEqual(
      input(exact)
    );
    expect(
      createSettlementWorkSchema.safeParse(input(`${exact}x`)).success
    ).toBe(false);
  });

  it('accepts up to 1,000 unique feed items', () => {
    const items = Array.from({ length: 1001 }, (_, i) => ({
      ...first,
      itemId: id(1000 + i),
      sellerSku: `SKU ${i}`,
    }));

    expect(
      createSettlementWorkSchema.safeParse({ ...work, items: items.slice(1) })
        .success
    ).toBe(true);
    expect(
      createSettlementWorkSchema.safeParse({ ...work, items }).success
    ).toBe(false);
  });

  it.each([
    [
      'feed reads',
      { ...feed, revision: 4, spent: 3 },
      { ...feed, revision: 4, spent: 4 },
    ],
    ['catalog reads', { ...catalog, spent: 8 }, { ...catalog, spent: 9 }],
    ['revision', { ...feed, revision: 17007 }, { ...feed, revision: 17008 }],
  ])('enforces the %s budget', (_, atLimit, overLimit) => {
    expect(
      createSettlementWorkSchema.safeParse({ ...work, checkpoint: atLimit })
        .success
    ).toBe(true);
    expect(
      createSettlementWorkSchema.safeParse({ ...work, checkpoint: overLimit })
        .success
    ).toBe(false);
  });
});
