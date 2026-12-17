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

const verifyInJumia =
  'Verify in Jumia whether this seller SKU is already listed before confirming a new selection.';
const duplicateCheckPresentation: Record<
  Item['duplicateCheckStatus'],
  { label: string; guidance?: string }
> = {
  queued: { label: 'Seller SKU was waiting to be checked' },
  checking: { label: 'Seller SKU check was in progress' },
  not_found: { label: 'No matching seller SKU found' },
  found: {
    label: 'Existing seller SKU found',
    guidance:
      'The duplicate check blocked this item and did not link it to the listing. Check the existing listing in Jumia. Cancel unsent work if appropriate, and resolve the conflict before confirming a new selection.',
  },
  ambiguous: {
    label: 'Seller SKU check was inconclusive',
    guidance: verifyInJumia,
  },
  failed: { label: 'Could not check the seller SKU', guidance: verifyInJumia },
};

function cachedSubmissionKind(
  batchStatus: Batch['status'],
  item: Item
):
  | 'cancelled-before-send'
  | 'not-started'
  | 'unknown'
  | 'created'
  | 'rejected' {
  if (item.submissionStatus === 'cancelled') return 'cancelled-before-send';
  if (item.batchFeedId) {
    if (item.submissionStatus === 'completed') return 'created';
    if (item.submissionStatus === 'failed') return 'rejected';
  }
  if (
    (batchStatus === 'preflight' || batchStatus === 'preflight_blocked') &&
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
  const { batch, section, nextCursor, protectedHistory } = page;
  const items = section === 'items' ? page.items : [];
  if (
    protectedHistory &&
    (protectedHistory.batchId !== batch.id ||
      protectedHistory.attempted > batch.totalItems)
  )
    return null;
  const protectedCounts = protectedHistory
    ? {
        attempted: protectedHistory.attempted,
        receipted: protectedHistory.receipted,
        unresolved: protectedHistory.unresolved,
        disputed: protectedHistory.disputed,
      }
    : null;
  const disputed = new Set(protectedHistory?.disputes);
  const saved = new Map(
    (section === 'items' ? (page.savedObservations ?? []) : []).map(
      (observation) => [observation.itemId, observation] as const
    )
  );
  const submissionKinds = items.map((item) =>
    cachedSubmissionKind(batch.status, item)
  );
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
    rows: submissionKinds.map((kind) => ({
      sellerSku: null,
      submission: { kind },
    })),
  });
  const common = {
    ...presentation,
    batch,
    nextCursor,
    protectedCounts,
    protectedObservedAt: protectedHistory?.observedAt ?? null,
    disputedFeedIds: protectedHistory?.disputes ?? [],
  };
  if (section === 'feeds') {
    return {
      ...common,
      section,
      rows: null,
      feeds: page.feeds.map((feed) => ({
        ...feed,
        receipt: disputed.has(feed.id)
          ? ({ kind: 'disputed' } as const)
          : feed.feedId === null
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
      submission:
        item.batchFeedId && disputed.has(item.batchFeedId)
          ? { label: 'Receipt disputed; creation remains unresolved' }
          : submissionKinds[index] === 'not-started'
            ? { label: 'Submission not started at this saved state' }
            : rows[index].submission,
      duplicateCheck: duplicateCheckPresentation[item.duplicateCheckStatus],
      receipt: { kind: 'unknown' } as const,
      savedLifecycle: saved.get(item.id) ?? null,
    })),
  };
}
