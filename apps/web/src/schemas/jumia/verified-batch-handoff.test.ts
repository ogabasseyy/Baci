import { describe, expect, it } from 'vitest';
import {
  batchEndpointRequestSchema,
  batchHandoffResponseSchema,
  batchReviewSchema,
  batchStagingDestinationSchema,
  pendingBatchConfirmationSchema,
} from './verified-batch-handoff';

const id = 'bc19952f-a873-4b65-a938-becd0fa37200';
const digest = `jumia-exact-batch-v1:${'c'.repeat(64)}`;
const references = {
  merchantId: id,
  integrationId: id,
  selectionId: id,
  sourceCategoryId: id,
  jumiaCategoryCode: '42',
};
const confirmation = { ...references, digest, idempotencyKey: 'a'.repeat(8) };
const receipt = {
  batchId: id,
  status: 'cancelled',
  totalItems: 2000,
  replayed: true,
};
const proof = {
  scope: 'exact-selection',
  digest,
  shopId: 'synthetic-shop',
  countryCode: 'NG',
  expiresAt: '2026-12-17T06:30:00+00:00',
  selectionProductCount: 1,
  selectionItemCount: 1,
  intent: {
    merchantId: id,
    integrationId: id,
    selectionId: id,
    sourceCategoryId: id,
    businessClientCode: 'synthetic-ng',
    productIds: [id],
    sourceVersions: [{ productId: id, sourceVersion: '2'.repeat(64) }],
    items: [
      {
        productId: id,
        variantId: null,
        parentSku: 'SKU',
        sellerSku: 'SKU',
        jumiaCategoryCode: '42',
        mappingIntent: {},
      },
    ],
  },
};

describe('verified batch endpoint contract', () => {
  it('accepts branch-specific review and bounded confirmation input', () => {
    expect(batchEndpointRequestSchema.parse(references)).toEqual(references);
    expect(batchEndpointRequestSchema.parse(confirmation)).toEqual(
      confirmation
    );
    expect(
      batchEndpointRequestSchema.safeParse({
        ...confirmation,
        jumiaCategoryCode: '9'.repeat(15),
        idempotencyKey: 'a'.repeat(200),
      }).success
    ).toBe(true);
  });

  it.each([
    { merchantId: 'other' },
    { integrationId: 'other' },
    { selectionId: 'other' },
    { sourceCategoryId: 'other' },
    { jumiaCategoryCode: '0' },
    { jumiaCategoryCode: '01' },
    { jumiaCategoryCode: '9'.repeat(16) },
    { jumiaCategoryCode: 42 },
    { digest: `jumia-preflight-v1:${'c'.repeat(64)}` },
    { digest: `jumia-exact-batch-v1:${'A'.repeat(64)}` },
    { digest: undefined },
    { idempotencyKey: undefined },
    { idempotencyKey: 'a'.repeat(7) },
    { idempotencyKey: 'a'.repeat(201) },
    { idempotencyKey: '  invalid-key' },
    { idempotencyKey: 'invalid\u0000key' },
    { items: [{ sellerSku: 'untrusted' }] },
  ])('rejects invalid confirmation fields %j', (invalid) => {
    expect(
      batchEndpointRequestSchema.safeParse({ ...confirmation, ...invalid })
        .success
    ).toBe(false);
  });

  it('validates proof, receipt and recovery at their boundaries', () => {
    expect(batchReviewSchema.parse(proof)).toEqual(proof);
    for (const invalid of [
      { scope: 'page' },
      { countryCode: 'GH' },
      { shopId: '' },
      { shopId: 'x'.repeat(257) },
      { expiresAt: 'tomorrow' },
      { selectionProductCount: 501 },
      { selectionItemCount: 2001 },
      { selectionProductCount: 0 },
      { selectionItemCount: 0 },
    ]) {
      expect(
        batchReviewSchema.safeParse({ ...proof, ...invalid }).success
      ).toBe(false);
    }
    expect(batchHandoffResponseSchema.parse(receipt)).toEqual(receipt);
    for (const invalid of [
      { status: 'sent' },
      { replayed: 'true' },
      { batchId: '' },
      { totalItems: 0 },
      { totalItems: 2001 },
    ]) {
      expect(
        batchHandoffResponseSchema.safeParse({ ...receipt, ...invalid }).success
      ).toBe(false);
    }
    const saved = {
      request: confirmation,
      totalItems: 1,
      shopId: proof.shopId,
      businessClientCode: proof.intent.businessClientCode,
    };
    expect(pendingBatchConfirmationSchema.safeParse(saved).success).toBe(true);
    expect(
      pendingBatchConfirmationSchema.safeParse({ ...saved, shopId: undefined })
        .success
    ).toBe(false);
    expect(
      pendingBatchConfirmationSchema.safeParse({
        request: references,
        totalItems: 1,
      }).success
    ).toBe(false);
    expect(
      pendingBatchConfirmationSchema.safeParse({
        request: confirmation,
        totalItems: 2001,
      }).success
    ).toBe(false);
  });

  it('refuses incomplete, duplicate and uncovered review evidence', () => {
    const item = proof.intent.items[0];
    const other = '85261e34-9925-4c29-b193-a1399168e379';
    const intent = proof.intent;
    for (const patch of [
      { selectionProductCount: 2 },
      { selectionItemCount: 2 },
      {
        selectionItemCount: 2,
        intent: { ...intent, items: [item, { ...item, sellerSku: 'OTHER' }] },
      },
      {
        selectionItemCount: 2,
        intent: { ...intent, items: [item, { ...item, variantId: other }] },
      },
      { intent: { ...intent, items: [{ ...item, productId: other }] } },
      {
        intent: {
          ...intent,
          sourceVersions: [{ productId: other, sourceVersion: '2'.repeat(64) }],
        },
      },
    ]) {
      expect(batchReviewSchema.safeParse({ ...proof, ...patch }).success).toBe(
        false
      );
    }
  });

  it.each([
    ['PS5 SLIM', true],
    ['é'.repeat(256), true],
    [`${'é'.repeat(256)}x`, false],
    ['\u00a0PS5', false],
    ['PS5\u0085SLIM', false],
  ])('enforces the exact UTF-8 SKU contract for %j', (sellerSku, success) => {
    expect(
      batchReviewSchema.safeParse({
        ...proof,
        intent: {
          ...proof.intent,
          items: [
            { ...proof.intent.items[0], sellerSku, parentSku: sellerSku },
          ],
        },
      }).success
    ).toBe(success);
  });

  it('accepts only an active locally bound exact Nigeria destination as a UI prerequisite', () => {
    const bound = {
      id,
      shop_id: 'shop',
      marketplace_key: 'bound-client',
      country_code: 'NG',
      is_active: true,
    };
    expect(batchStagingDestinationSchema.safeParse(bound).success).toBe(true);
    for (const invalid of [
      { is_active: false },
      { country_code: 'GH' },
      { country_code: null },
      { shop_id: 'oauth' },
      { shop_id: ' trailing ' },
      { shop_id: 'é'.repeat(129) },
      { marketplace_key: 'default' },
      { marketplace_key: 'OAuth' },
      { marketplace_key: 'a\u0000b' },
      { marketplace_key: null },
    ]) {
      expect(
        batchStagingDestinationSchema.safeParse({ ...bound, ...invalid })
          .success
      ).toBe(false);
    }
  });
});
