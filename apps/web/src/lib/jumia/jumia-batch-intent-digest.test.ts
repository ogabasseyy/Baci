import { describe, expect, it } from 'vitest';
import { createJumiaBatchIntentDigest } from './jumia-batch-intent-digest';

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, '0')}`;
const item = {
  productId: id(5),
  variantId: id(7),
  parentSku: 'Parent-É',
  sellerSku: 'Variant-42',
  jumiaCategoryCode: '1234',
  mappingIntent: {},
};
const version = { productId: id(5), sourceVersion: 'a'.repeat(64) };
const intent = {
  merchantId: id(1),
  selectionId: id(2),
  integrationId: id(3),
  sourceCategoryId: id(4),
  businessClientCode: 'Client-NG',
  productIds: [id(5), id(6)],
  sourceVersions: [version, { ...version, productId: id(6) }],
  items: [
    item,
    { ...item, productId: id(6), variantId: null, sellerSku: 'Standalone' },
  ],
};
const evidence = {
  scope: 'exact-selection',
  shopId: 'Shop-42',
  countryCode: 'NG',
  selectionProductCount: 2,
  selectionItemCount: 2,
  intent,
} as const;

describe('Jumia batch confirmation digest', () => {
  it('produces the existing versioned SHA-256 format', () => {
    expect(createJumiaBatchIntentDigest(evidence)).toMatch(
      /^jumia-batch-intent-v1:[0-9a-f]{64}$/
    );
  });

  it('is stable across collection order, object construction order and expiry', () => {
    const renewal = {
      intent: {
        items: [...intent.items].reverse().map((value) => ({
          mappingIntent: {},
          jumiaCategoryCode: value.jumiaCategoryCode,
          sellerSku: value.sellerSku,
          parentSku: value.parentSku,
          variantId: value.variantId,
          productId: value.productId,
        })),
        sourceVersions: [...intent.sourceVersions].reverse().map((value) => ({
          sourceVersion: value.sourceVersion,
          productId: value.productId,
        })),
        productIds: [...intent.productIds].reverse(),
        businessClientCode: intent.businessClientCode,
        sourceCategoryId: intent.sourceCategoryId,
        integrationId: intent.integrationId,
        selectionId: intent.selectionId,
        merchantId: intent.merchantId,
      },
      selectionItemCount: evidence.selectionItemCount,
      selectionProductCount: evidence.selectionProductCount,
      countryCode: evidence.countryCode,
      shopId: evidence.shopId,
      scope: evidence.scope,
      expiresAt: '2099-04-01T00:00:00Z',
    };
    expect(createJumiaBatchIntentDigest(renewal)).toBe(
      createJumiaBatchIntentDigest(evidence)
    );
  });

  it.each([
    { shopId: 'Shop-43' },
    { shopId: 'shop-42' },
    { selectionProductCount: 3 },
    { selectionItemCount: 3 },
    { intent: { ...intent, merchantId: id(9) } },
    { intent: { ...intent, selectionId: id(9) } },
    { intent: { ...intent, integrationId: id(9) } },
    { intent: { ...intent, sourceCategoryId: id(9) } },
    { intent: { ...intent, businessClientCode: 'Client-ng' } },
    { intent: { ...intent, productIds: [id(9), id(6)] } },
    {
      intent: {
        ...intent,
        sourceVersions: [
          { ...version, sourceVersion: 'b'.repeat(64) },
          intent.sourceVersions[1],
        ],
      },
    },
    {
      intent: {
        ...intent,
        sourceVersions: [
          { ...version, productId: id(9) },
          intent.sourceVersions[1],
        ],
      },
    },
  ])('changes for exact scope or version evidence %j', (patch) => {
    expect(createJumiaBatchIntentDigest({ ...evidence, ...patch })).not.toBe(
      createJumiaBatchIntentDigest(evidence)
    );
  });

  it.each([
    { productId: id(9) },
    { variantId: id(9) },
    { variantId: null },
    { parentSku: 'parent-É' },
    { parentSku: 'Parent-E\u0301' },
    { sellerSku: 'variant-42' },
    { jumiaCategoryCode: '01234' },
  ])('changes for each exact item binding %j', (patch) => {
    const items = [{ ...item, ...patch }, intent.items[1]];
    expect(
      createJumiaBatchIntentDigest({
        ...evidence,
        intent: { ...intent, items },
      })
    ).not.toBe(createJumiaBatchIntentDigest(evidence));
  });
});
