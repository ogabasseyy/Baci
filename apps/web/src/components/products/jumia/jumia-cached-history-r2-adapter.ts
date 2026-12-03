import type {
  jumiaProductExportBatchItemResponseSchema,
  jumiaProductExportBatchResponseSchema,
} from '../../../schemas/jumia/product-export-batch-control-response';
import {
  jumiaProductExportBatchDetailRequestScopeSchema,
  jumiaProductExportBatchDetailWireSchema,
} from '../../../schemas/jumia/product-export-batch-detail-wire';
import { presentJumiaCachedHistory } from './jumia-cached-history-presentation';

type Batch = ReturnType<typeof jumiaProductExportBatchResponseSchema.parse>;
type Item = ReturnType<typeof jumiaProductExportBatchItemResponseSchema.parse>;

function cachedSubmissionKind(batchStatus: Batch['status'], item: Item) {
  if (item.submissionStatus === 'cancelled') return 'cancelled-before-send';
  if (
    batchStatus === 'preflight' &&
    item.submissionStatus === 'queued' &&
    item.batchFeedId === null
  ) {
    return 'not-started';
  }
  return 'unknown';
}

/**
 * Presents one cached R2 response matching the requested batch and section.
 * This is response validation, not merchant authorization or a provider refresh.
 * Streams load independently; a terminal page is not complete history.
 */
export function adaptJumiaR2CachedHistory(
  response: unknown,
  expected: unknown
) {
  const request =
    jumiaProductExportBatchDetailRequestScopeSchema.safeParse(expected);
  if (!request.success) return null;
  const parsed = jumiaProductExportBatchDetailWireSchema.safeParse(response);
  if (
    !parsed.success ||
    parsed.data.batch.id !== request.data.batchId ||
    parsed.data.section !== request.data.section
  ) {
    return null;
  }
  const page = parsed.data;
  const { batch, section, nextCursor } = page;
  const items = section === 'items' ? page.items : [];
  const { rows, ...presentation } = presentJumiaCachedHistory({
    destinationLabel: `${batch.countryCode} · ${batch.businessClientCode}`,
    connected: null,
    counts: {
      original: batch.totalItems,
      cancelled: batch.cancelledItems,
      submitted: null,
      unresolved: null,
    },
    preflight: null,
    rows: items.map((item) => ({
      sellerSku: null,
      submission: { kind: cachedSubmissionKind(batch.status, item) },
    })),
  });
  const common = { ...presentation, batch, nextCursor };
  if (section === 'feeds') {
    return {
      ...common,
      section,
      rows: null,
      feeds: page.feeds.map((feed) => ({
        ...feed,
        receipt:
          feed.feedId === null
            ? ({ kind: 'not-recorded' } as const)
            : ({ kind: 'recorded', feedId: feed.feedId } as const),
      })),
    };
  }

  return {
    ...common,
    section,
    feeds: null,
    rows: page.items.map((item, index) => ({
      ...rows[index],
      ...item,
      receipt: { kind: 'unknown' } as const,
    })),
  };
}
