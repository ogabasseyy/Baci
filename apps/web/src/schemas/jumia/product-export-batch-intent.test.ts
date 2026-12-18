import { describe, expect, it } from 'vitest';
import {
  jumiaBatchIntentProofSchema,
  jumiaBatchIntentRequestSchema,
} from './product-export-batch-intent';

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, '0')}`;
const productId = id(5);
const sourceVersion = { productId, sourceVersion: 'a'.repeat(64) };
const item = {
  productId,
  variantId: null,
  parentSku: 'parent',
  sellerSku: 'seller',
  jumiaCategoryCode: '1234',
  mappingIntent: {},
};
const intent = {
  merchantId: id(1),
  selectionId: id(2),
  integrationId: id(3),
  sourceCategoryId: id(4),
  businessClientCode: 'Client-NG',
  productIds: [productId],
  sourceVersions: [sourceVersion],
  items: [item],
};
const proof = {
  scope: 'exact-selection',
  shopId: 'Shop-42',
  countryCode: 'NG',
  digest: `jumia-batch-intent-v1:${'b'.repeat(64)}`,
  expiresAt: '2099-01-01T00:00:00Z',
  selectionProductCount: 1,
  selectionItemCount: 1,
  intent,
};

describe('Jumia batch confirmation proof', () => {
  it('preserves exact evidence for a complete selection', () => {
    expect(jumiaBatchIntentProofSchema.parse(proof)).toEqual(proof);
    const variants = [
      { ...item, variantId: id(6), sellerSku: 'Variant é' },
      { ...item, variantId: id(7), sellerSku: 'Variant e\u0301' },
    ];
    const multi = {
      ...proof,
      selectionItemCount: 2,
      intent: { ...intent, items: variants },
    };
    expect(jumiaBatchIntentProofSchema.parse(multi)).toEqual(multi);
  });

  it.each([
    { shopId: undefined },
    { shopId: '' },
    { shopId: ' Shop-42' },
    { shopId: 'Shop\0-42' },
    { shopId: '\ud800' },
    { shopId: '😀'.repeat(65) },
    ...['oauth', 'DEFAULT', 'unknown', 'Null', 'undefined'].map((shopId) => ({
      shopId,
    })),
    { countryCode: undefined },
    { countryCode: 'ng' },
    { countryCode: 'KE' },
    { selectionItemCount: undefined },
    { selectionItemCount: 2 },
    { selectionItemCount: 2001 },
    { selectionProductCount: 2 },
    { selectionProductCount: 501 },
    { expiresAt: 'invalid' },
    { scope: 'page' },
    { accessToken: 'synthetic-secret' },
  ])('rejects invalid or partial proof fields %j', (patch) => {
    expect(
      jumiaBatchIntentProofSchema.safeParse({ ...proof, ...patch }).success
    ).toBe(false);
  });

  it.each([
    [
      'unbound source',
      { sourceVersions: [{ ...sourceVersion, productId: id(6) }] },
    ],
    [
      'duplicate source rows',
      { sourceVersions: [sourceVersion, sourceVersion] },
    ],
    ['duplicate products', { productIds: [productId, productId] }],
    ['unbound item', { items: [{ ...item, productId: id(6) }] }],
    ['duplicate items', { items: [item, item] }],
    [
      'duplicate variants',
      {
        items: [
          { ...item, variantId: id(6) },
          { ...item, variantId: id(6), sellerSku: 'different' },
        ],
      },
    ],
    [
      'mixed product and variant rows',
      { items: [item, { ...item, variantId: id(6), sellerSku: 'different' }] },
    ],
    [
      'duplicate seller SKUs',
      {
        items: [
          { ...item, variantId: id(6) },
          { ...item, variantId: id(7) },
        ],
      },
    ],
    [
      'nonempty mapping intent',
      { items: [{ ...item, mappingIntent: { categoryConfirmed: true } }] },
    ],
    ['embedded feed', { feed: {} }],
    ['oversized SKU', { items: [{ ...item, parentSku: 'p'.repeat(513) }] }],
    [
      'oversized products',
      { productIds: Array.from({ length: 501 }, (_, n) => id(10 + n)) },
    ],
    ['oversized items', { items: Array(2001).fill(item) }],
  ] as const)('rejects invalid evidence: %s', (_, patch) => {
    expect(
      jumiaBatchIntentProofSchema.safeParse({
        ...proof,
        selectionItemCount: 'items' in patch ? patch.items.length : 1,
        intent: { ...intent, ...patch },
      }).success
    ).toBe(false);
  });
});

describe('Jumia batch intent request', () => {
  const request = {
    merchantId: intent.merchantId,
    selectionId: intent.selectionId,
    integrationId: intent.integrationId,
    sourceCategoryId: intent.sourceCategoryId,
    digest: proof.digest,
    idempotencyKey: 'selection-1',
  };

  it('preserves the existing strict request shape', () => {
    expect(jumiaBatchIntentRequestSchema.parse(request)).toEqual(request);
  });

  it.each([
    { idempotencyKey: '         ' },
    { idempotencyKey: 'x'.repeat(201) },
    { idempotencyKey: 'test\0-key' },
    { digest: `jumia-preflight-v1:${'a'.repeat(64)}` },
    { mappings: [] },
    { payload: {} },
    { attempt: {} },
    { feed: {} },
    { sourceVersions: intent.sourceVersions },
    { sourcePage: { page: 1, limit: 1 } },
    { shopId: proof.shopId },
    { countryCode: proof.countryCode },
    { selectionItemCount: 1 },
  ])('rejects new request properties or malformed values %j', (patch) => {
    expect(
      jumiaBatchIntentRequestSchema.safeParse({ ...request, ...patch }).success
    ).toBe(false);
  });
});
