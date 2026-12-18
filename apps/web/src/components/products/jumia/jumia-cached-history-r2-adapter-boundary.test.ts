import { describe, expect, it } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '../../../schemas/jumia/product-export-batch-control';
import {
  jumiaProductExportBatchFeedResponseSchema,
  jumiaProductExportBatchItemResponseSchema,
  jumiaProductExportBatchResponseSchema,
} from '../../../schemas/jumia/product-export-batch-control-response';
import { adaptJumiaR2CachedHistory } from './jumia-cached-history-r2-adapter';

const createdAt = '2026-12-02T12:00:00.123456+00:00';
const batchId = '3abc0000-0000-4000-8000-000000000003';
const itemsRequest = { batchId, section: 'items' } as const;
const feedsRequest = { batchId, section: 'feeds' } as const;
const batch = jumiaProductExportBatchResponseSchema.parse({
  id: batchId,
  status: 'preflight',
  total_items: 12,
  cancelled_items: 3,
  business_client_code: 'test-ng',
  country_code: 'NG',
  integration_id: '40000000-0000-4000-8000-000000000004',
  created_at: createdAt,
  updated_at: createdAt,
});
const item = jumiaProductExportBatchItemResponseSchema.parse({
  id: '50000000-0000-4000-8000-000000000005',
  source_product_id: '70000000-0000-4000-8000-000000000007',
  source_variant_id: null,
  batch_feed_id: null,
  submission_status: 'queued',
  duplicate_check_status: 'queued',
  created_at: createdAt,
});
const feed = jumiaProductExportBatchFeedResponseSchema.parse({
  id: '60000000-0000-4000-8000-000000000006',
  feed_id: 'saved-receipt',
  status: 'completed',
  chunk_index: 0,
  created_at: createdAt,
});
const itemsPage = {
  batch,
  section: 'items',
  items: [item],
  feeds: [],
  nextCursor: 'opaque-unchanged_token',
} as const;

describe('cached R2 detail wire boundary', () => {
  it('presents a projected R2 page without rewriting microseconds or treating cached state as observation', () => {
    const response: unknown = JSON.parse(JSON.stringify(itemsPage));
    const view = adaptJumiaR2CachedHistory(response, itemsRequest);
    expect(view).toMatchObject({
      batch: { createdAt, updatedAt: createdAt },
      section: 'items',
      feeds: null,
      nextCursor: 'opaque-unchanged_token',
      rows: [
        {
          createdAt,
          submission: { label: 'Submission not started at this saved state' },
          receipt: { kind: 'unknown' },
          qc: { label: 'QC status unknown' },
          product: { label: 'Product unknown' },
          visibility: { label: 'Visibility unknown' },
        },
      ],
    });
  });

  it('accepts a projected feed stream and keeps a saved receipt separate from provider observations', () => {
    const result = adaptJumiaR2CachedHistory(
      { batch, section: 'feeds', feeds: [feed], items: [], nextCursor: null },
      feedsRequest
    );
    expect(result).toMatchObject({
      rows: null,
      feeds: [
        { createdAt, receipt: { kind: 'recorded', feedId: 'saved-receipt' } },
      ],
    });
  });

  it('keeps linked receipts and continuation positions in their own streams', () => {
    const merchantId = '10000000-0000-4000-8000-000000000001';
    const cachedBatch = {
      ...batch,
      status: 'submission_unknown',
      cancelledItems: 0,
    };
    const itemsCursor = encodeJumiaProductExportBatchCursor(
      { kind: 'item', merchantId, batchId },
      item
    );
    const feedsCursor = encodeJumiaProductExportBatchCursor(
      { kind: 'feed', merchantId, batchId },
      feed
    );
    const linkedItemsPage = {
      ...itemsPage,
      batch: cachedBatch,
      items: [
        {
          ...item,
          batchFeedId: feed.id,
          submissionStatus: 'submission_unknown',
        },
      ],
      nextCursor: itemsCursor,
    };
    const feedsPage = {
      batch: cachedBatch,
      section: 'feeds',
      feeds: [feed],
      items: [],
      nextCursor: feedsCursor,
    };

    expect(adaptJumiaR2CachedHistory(feedsPage, feedsRequest)).toMatchObject({
      section: 'feeds',
      nextCursor: feedsCursor,
      rows: null,
      feeds: [{ receipt: { kind: 'recorded', feedId: 'saved-receipt' } }],
    });
    expect(
      adaptJumiaR2CachedHistory(
        { ...feedsPage, feeds: [], nextCursor: null },
        feedsRequest
      )
    ).toMatchObject({
      section: 'feeds',
      nextCursor: null,
      rows: null,
      feeds: [],
      counts: { original: 12, cancelled: 0, submitted: null, unresolved: null },
    });
    expect(
      adaptJumiaR2CachedHistory(linkedItemsPage, itemsRequest)
    ).toMatchObject({
      section: 'items',
      nextCursor: itemsCursor,
      feeds: null,
      rows: [
        {
          batchFeedId: feed.id,
          submission: { label: 'Submission unknown' },
          receipt: { kind: 'unknown' },
        },
      ],
    });
  });

  it('rejects a feed page that includes item rows, even when the rows link to a loaded feed', () => {
    expect(
      adaptJumiaR2CachedHistory(
        {
          batch,
          section: 'feeds',
          feeds: [feed],
          items: [{ ...item, batchFeedId: feed.id }],
          nextCursor: null,
        },
        feedsRequest
      )
    ).toBeNull();
  });

  it('refuses a valid response for a different batch or section', () => {
    expect(
      adaptJumiaR2CachedHistory(itemsPage, {
        ...itemsRequest,
        batchId: '10000000-0000-4000-8000-000000000001',
      })
    ).toBeNull();
    expect(adaptJumiaR2CachedHistory(itemsPage, feedsRequest)).toBeNull();
  });

  it('matches mixed-case input as R2 does and preserves the original response', () => {
    expect(
      adaptJumiaR2CachedHistory(itemsPage, {
        ...itemsRequest,
        batchId: '3aBc0000-0000-4000-8000-000000000003',
      })
    ).toMatchObject({
      batch: { id: batchId, businessClientCode: 'test-ng' },
      nextCursor: 'opaque-unchanged_token',
    });
  });

  it.each([
    ['malformed batch ID', { ...itemsRequest, batchId: 'bad' }],
    ['invalid section', { ...itemsRequest, section: 'all' }],
    ['missing request', undefined],
  ])('rejects %s even with a valid payload', (_label, request) => {
    expect(adaptJumiaR2CachedHistory(itemsPage, request)).toBeNull();
  });

  it.each([
    ['null payload', null],
    ['zero original', { ...itemsPage, batch: { ...batch, totalItems: 0 } }],
    [
      'negative cancelled',
      { ...itemsPage, batch: { ...batch, cancelledItems: -1 } },
    ],
    [
      'overcancelled',
      { ...itemsPage, batch: { ...batch, cancelledItems: 13 } },
    ],
    ['opposite stream rows', { ...itemsPage, feeds: [feed] }],
    [
      'row cap exceeded',
      { ...itemsPage, items: Array.from({ length: 51 }, () => item) },
    ],
    ['invalid row ID', { ...itemsPage, items: [{ ...item, id: 'bad' }] }],
    [
      'invalid item state',
      { ...itemsPage, items: [{ ...item, submissionStatus: 'ready' }] },
    ],
    [
      'excess time precision',
      {
        ...itemsPage,
        items: [{ ...item, createdAt: '2026-12-02T12:00:00.1234567Z' }],
      },
    ],
    ['invalid cursor syntax', { ...itemsPage, nextCursor: 'url+/?=' }],
    ['oversized cursor', { ...itemsPage, nextCursor: 'a'.repeat(257) }],
    [
      'undefined receipt-group field',
      { ...itemsPage, items: [{ ...item, batchFeedId: undefined }] },
    ],
    [
      'unexpected raw detail',
      { ...itemsPage, items: [{ ...item, checkedAt: createdAt }] },
    ],
  ])('rejects %s', (_label, response) => {
    expect(adaptJumiaR2CachedHistory(response, itemsRequest)).toBeNull();
  });
});
