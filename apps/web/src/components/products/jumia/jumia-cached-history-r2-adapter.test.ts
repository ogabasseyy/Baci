import { describe, expect, it } from 'vitest';
import { adaptJumiaR2CachedHistory } from './jumia-cached-history-r2-adapter';

const createdAt = '2026-12-02T12:00:00.123456Z';
const batch = {
  id: '30000000-0000-4000-8000-000000000003',
  status: 'submission_unknown',
  totalItems: 12,
  cancelledItems: 3,
  businessClientCode: 'test-ng',
  countryCode: 'NG',
  integrationId: '40000000-0000-4000-8000-000000000004',
  createdAt,
  updatedAt: createdAt,
} as const;
const feed = {
  id: '60000000-0000-4000-8000-000000000006',
  feedId: null,
  status: 'submission_unknown',
  chunkIndex: 0,
  createdAt,
} as const;
const item = {
  id: '50000000-0000-4000-8000-000000000005',
  sourceProductId: '70000000-0000-4000-8000-000000000007',
  sourceVariantId: null,
  batchFeedId: feed.id,
  submissionStatus: 'submission_unknown',
  duplicateCheckStatus: 'not_found',
  createdAt,
} as const;
const itemsRequest = { batchId: batch.id, section: 'items' } as const;
const feedsRequest = { batchId: batch.id, section: 'feeds' } as const;

describe('adaptJumiaR2CachedHistory', () => {
  it('only accepts timestamped unverified observations for items on this page', () => {
    const saved = {
      itemId: item.id,
      checkedAt: '2026-12-02T12:00:00.456Z',
      listing: {
        product: 'found',
        clientListing: 'active',
        visibility: 'visible',
        qc: 'approved',
      },
    };
    const response = {
      batch,
      section: 'items',
      items: [item],
      feeds: [],
      nextCursor: null,
    };
    expect(
      adaptJumiaR2CachedHistory(
        { ...response, savedObservations: [saved] },
        itemsRequest
      )?.rows?.[0]?.savedLifecycle
    ).toEqual(saved);
    expect(
      adaptJumiaR2CachedHistory(
        { ...response, savedObservations: [{ ...saved, live: true }] },
        itemsRequest
      )
    ).toBeNull();
    expect(
      adaptJumiaR2CachedHistory(
        {
          ...response,
          savedObservations: [{ ...saved, itemId: item.sourceProductId }],
        },
        itemsRequest
      )
    ).toBeNull();
  });
  it('shows settled siblings in a mixed batch without implying QC or visibility', () => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch: { ...batch, status: 'partial' },
        section: 'items',
        items: [
          { ...item, submissionStatus: 'completed' },
          { ...item, id: item.sourceProductId, submissionStatus: 'failed' },
        ],
        feeds: [],
        nextCursor: null,
      },
      itemsRequest
    );

    expect(
      view?.rows?.map(({ submission, qc, visibility }) => [
        submission.label,
        qc.label,
        visibility.label,
      ])
    ).toEqual([
      ['Saved creation confirmed', 'QC status unknown', 'Visibility unknown'],
      ['Saved creation rejected', 'QC status unknown', 'Visibility unknown'],
    ]);
  });
  it('subordinates a saved receipt to a later dispute and uses whole-batch counts', () => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch,
        section: 'feeds',
        items: [],
        feeds: [
          { ...feed, feedId: 'saved-provider-receipt', status: 'completed' },
        ],
        protectedHistory: {
          batchId: batch.id,
          observedAt: createdAt,
          attempted: 4,
          receipted: 1,
          unresolved: 3,
          disputed: 2,
          disputes: [feed.id],
        },
        nextCursor: null,
      },
      feedsRequest
    );

    expect(view?.protectedCounts).toEqual({
      attempted: 4,
      receipted: 1,
      unresolved: 3,
      disputed: 2,
    });
    expect(view?.feeds?.[0].receipt).toEqual({ kind: 'disputed' });
  });
  it('keeps the item state and frozen destination independent of missing feed and product evidence', () => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch,
        section: 'items',
        items: [item],
        feeds: [],
        nextCursor: 'opaque-cursor',
      },
      itemsRequest
    );

    expect(view).toMatchObject({
      batch,
      destinationLabel: 'NG · test-ng',
      counts: { original: 12, cancelled: 3, submitted: null, unresolved: null },
      preflight: null,
      section: 'items',
      nextCursor: 'opaque-cursor',
      feeds: null,
      rows: [
        {
          ...item,
          sellerSku: null,
          submission: { label: 'Submission unknown' },
          receipt: { kind: 'unknown' },
          qc: { label: 'QC status unknown' },
          product: { label: 'Product unknown' },
          visibility: { label: 'Visibility unknown' },
        },
      ],
    });
  });

  it('distinguishes a loaded feed without a receipt from a saved receipt without claiming observation time', () => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch,
        section: 'feeds',
        items: [],
        feeds: [
          feed,
          {
            ...feed,
            id: '80000000-0000-4000-8000-000000000008',
            feedId: 'saved-receipt',
            status: 'completed',
          },
        ],
        nextCursor: null,
      },
      feedsRequest
    );

    expect(view?.rows).toBeNull();
    expect(view?.feeds).toEqual([
      { ...feed, receipt: { kind: 'not-recorded' } },
      {
        id: '80000000-0000-4000-8000-000000000008',
        feedId: 'saved-receipt',
        status: 'completed',
        chunkIndex: 0,
        createdAt,
        receipt: { kind: 'recorded', feedId: 'saved-receipt' },
      },
    ]);
  });

  it('keeps an empty terminal items page distinct from an unrequested feed stream', () => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch,
        section: 'items',
        items: [],
        feeds: [],
        nextCursor: null,
      },
      itemsRequest
    );

    expect(view?.rows).toEqual([]);
    expect(view?.feeds).toBeNull();
    expect(view?.nextCursor).toBeNull();
    expect(view?.counts.original).toBe(12);
  });

  it.each([
    ['preflight', 'queued', null, 'Submission not started at this saved state'],
    [
      'preflight_blocked',
      'queued',
      null,
      'Submission not started at this saved state',
    ],
    ['preflight_blocked', 'queued', feed.id, 'Submission unknown'],
    ['preflight_blocked', 'processing', null, 'Submission unknown'],
    ['preflight_blocked', 'submission_unknown', null, 'Submission unknown'],
    ['preflight_blocked', 'cancelled', null, 'Cancelled before submission'],
    ['preflight', 'queued', feed.id, 'Submission unknown'],
    ['submission_unknown', 'queued', null, 'Submission unknown'],
    ['preflight', 'submission_unknown', null, 'Submission unknown'],
  ] as const)('labels cached %s batch, %s item, and feed group %s conservatively', (status, submissionStatus, batchFeedId, label) => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch: { ...batch, status },
        section: 'items',
        items: [
          {
            ...item,
            submissionStatus,
            batchFeedId,
            duplicateCheckStatus: 'queued',
          },
        ],
        feeds: [],
        nextCursor: null,
      },
      itemsRequest
    );

    expect(view?.rows?.[0]).toMatchObject({
      submissionStatus,
      batchFeedId,
      submission: { label },
      receipt: { kind: 'unknown' },
    });
  });

  it.each([
    ['cancelled', 'Cancelled before submission'],
    ['queued', 'Submission unknown'],
    ['processing', 'Submission unknown'],
    ['completed', 'Submission unknown'],
    ['failed', 'Submission unknown'],
  ] as const)('preserves cached %s without inferring a receipt', (submissionStatus, label) => {
    const view = adaptJumiaR2CachedHistory(
      {
        batch,
        section: 'items',
        items: [{ ...item, batchFeedId: null, submissionStatus }],
        feeds: [],
        nextCursor: null,
      },
      itemsRequest
    );

    expect(view?.rows?.[0]).toMatchObject({
      submissionStatus,
      submission: { label },
      receipt: { kind: 'unknown' },
    });
  });
});
