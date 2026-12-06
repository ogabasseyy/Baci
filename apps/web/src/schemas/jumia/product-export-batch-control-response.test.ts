import { describe, expect, it } from 'vitest';
import {
  jumiaProductExportBatchCancellationResponseSchema,
  jumiaProductExportBatchFeedResponseSchema,
  jumiaProductExportBatchItemResponseSchema,
  jumiaProductExportBatchResponseSchema,
} from './product-export-batch-control-response';

const batchId = '10000000-0000-4000-8000-000000000001';
const integrationId = '20000000-0000-4000-8000-000000000002';
const itemId = '30000000-0000-4000-8000-000000000003';
const sourceProductId = '40000000-0000-4000-8000-000000000004';
const sourceVariantId = '50000000-0000-4000-8000-000000000005';
const feedRowId = '60000000-0000-4000-8000-000000000006';
const createdAt = '2026-12-02T20:49:22.123456+00:00';
const updatedAt = '2026-12-02T20:49:35.678901Z';

const batchRow = {
  id: batchId,
  status: 'submission_unknown',
  total_items: 3,
  cancelled_items: 1,
  business_client_code: 'exact-client-NG',
  country_code: 'NG',
  integration_id: integrationId,
  created_at: createdAt,
  updated_at: updatedAt,
};

const itemRow = {
  id: itemId,
  source_product_id: sourceProductId,
  source_variant_id: null,
  batch_feed_id: null,
  submission_status: 'queued',
  duplicate_check_status: 'ambiguous',
  created_at: createdAt,
};

const feedRow = {
  id: feedRowId,
  feed_id: null,
  status: 'submission_unknown',
  chunk_index: 0,
  created_at: createdAt,
};

const cancellationRow = {
  batch_id: batchId,
  status: 'submission_unknown',
  cancelled_items: 2,
};

describe('cached export batch response projections', () => {
  it('exposes only the batch projection with unchanged timestamp precision', () => {
    expect(
      jumiaProductExportBatchResponseSchema.parse({
        ...batchRow,
        jumia_environment: 'staging',
        jumia_shop_id: 'internal-shop',
        request_contract: { id: 'not-public' },
        request_fingerprint: 'not-public',
        idempotency_key: 'not-public',
      })
    ).toStrictEqual({
      id: batchId,
      status: 'submission_unknown',
      totalItems: 3,
      cancelledItems: 1,
      businessClientCode: 'exact-client-NG',
      countryCode: 'NG',
      integrationId,
      createdAt,
      updatedAt,
    });
  });

  it.each([
    { id: 'invalid' },
    { status: 'live' },
    { total_items: 0 },
    { cancelled_items: 4 },
    { cancelled_items: -1 },
    { business_client_code: '   ' },
    { country_code: 'KE' },
    { integration_id: null },
    { created_at: '2026-02-30T20:49:22.123456Z' },
    { updated_at: '2026-12-02T20:49:22.1234567Z' },
  ])('fails closed on malformed batch row field %j', (overrides) => {
    expect(
      jumiaProductExportBatchResponseSchema.safeParse({
        ...batchRow,
        ...overrides,
      }).success
    ).toBe(false);
  });

  it('preserves source identity and explicit null links without exposing item internals', () => {
    expect(
      jumiaProductExportBatchItemResponseSchema.parse({
        ...itemRow,
        product_id: null,
        variant_id: null,
        mapping_intent: { id: 'not-public' },
        preflight_claim_token: 'not-public',
        source_version: 'not-public',
      })
    ).toStrictEqual({
      id: itemId,
      sourceProductId,
      sourceVariantId: null,
      batchFeedId: null,
      submissionStatus: 'queued',
      duplicateCheckStatus: 'ambiguous',
      createdAt,
    });
  });

  it('maps linked item IDs independently of live product and variant rows', () => {
    const projected = jumiaProductExportBatchItemResponseSchema.parse({
      ...itemRow,
      source_variant_id: sourceVariantId,
      batch_feed_id: feedRowId,
      product_id: null,
      variant_id: null,
    });
    expect(projected.sourceVariantId).toBe(sourceVariantId);
    expect(projected.batchFeedId).toBe(feedRowId);
  });

  it.each([
    { source_product_id: null },
    { source_variant_id: undefined },
    { batch_feed_id: 'not-a-uuid' },
    { submission_status: 'in_progress' },
    { duplicate_check_status: 'cancelled' },
  ])('fails closed on malformed item row field %j', (overrides) => {
    expect(
      jumiaProductExportBatchItemResponseSchema.safeParse({
        ...itemRow,
        ...overrides,
      }).success
    ).toBe(false);
  });

  it('preserves a null feed receipt and excludes attempt or provider internals', () => {
    expect(
      jumiaProductExportBatchFeedResponseSchema.parse({
        ...feedRow,
        attempt_token: 'not-public',
        claim_owner: 'not-public',
        outbound_payload_digest: 'not-public',
        provider_response_body: 'not-public',
      })
    ).toStrictEqual({
      id: feedRowId,
      feedId: null,
      status: 'submission_unknown',
      chunkIndex: 0,
      createdAt,
    });
  });

  it('keeps the opaque provider receipt distinct from the feed row ID', () => {
    expect(
      jumiaProductExportBatchFeedResponseSchema.parse({
        ...feedRow,
        feed_id: 'provider-001',
        status: 'processing',
      })
    ).toMatchObject({
      id: feedRowId,
      feedId: 'provider-001',
      status: 'processing',
    });
  });

  it.each([
    { feed_id: '' },
    { feed_id: undefined },
    { chunk_index: -1 },
    { chunk_index: 1.5 },
    { status: 'preflight' },
  ])('fails closed on malformed feed row field %j', (overrides) => {
    expect(
      jumiaProductExportBatchFeedResponseSchema.safeParse({
        ...feedRow,
        ...overrides,
      }).success
    ).toBe(false);
  });

  it('does not reinterpret an unknown batch as cancelled after partial cancellation', () => {
    expect(
      jumiaProductExportBatchCancellationResponseSchema.parse({
        ...cancellationRow,
        claim_token: 'not-public',
      })
    ).toStrictEqual({
      batchId,
      status: 'submission_unknown',
      cancelledItems: 2,
    });
  });

  it.each([
    { batch_id: undefined },
    { status: 'live' },
    { cancelled_items: -1 },
    { cancelled_items: '2' },
  ])('fails closed on malformed cancellation result field %j', (overrides) => {
    expect(
      jumiaProductExportBatchCancellationResponseSchema.safeParse({
        ...cancellationRow,
        ...overrides,
      }).success
    ).toBe(false);
  });
});
