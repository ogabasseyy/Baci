import { describe, expect, it } from 'vitest';
import {
  beginJumiaCachedHistoryPage,
  type JumiaCachedHistoryPageState,
  protectedEvidence,
  resetJumiaCachedHistoryPages,
  settleJumiaCachedHistoryPage,
} from './jumia-cached-history-page-state';

const scope = {
  merchantId: '10000000-0000-4000-8000-000000000001',
  batchId: '30000000-0000-4000-8000-000000000003',
};
const createdAt = '2026-12-02T12:00:00.123456+00:00';
const batch = {
  id: scope.batchId,
  status: 'submission_unknown',
  totalItems: 60,
  cancelledItems: 3,
  businessClientCode: 'test-ng',
  countryCode: 'NG',
  integrationId: '40000000-0000-4000-8000-000000000004',
  createdAt,
  updatedAt: createdAt,
};
const feed = {
  id: '60000000-0000-4000-8000-000000000006',
  feedId: 'saved-receipt',
  status: 'completed',
  chunkIndex: 0,
  createdAt,
};
const item = {
  id: '50000000-0000-4000-8000-000000000005',
  sourceProductId: '70000000-0000-4000-8000-000000000007',
  sourceVariantId: null,
  batchFeedId: feed.id,
  submissionStatus: 'submission_unknown',
  duplicateCheckStatus: 'not_found',
  createdAt,
};
const olderItem = { ...item, id: '50000000-0000-4000-8000-000000000004' };
const itemPage = {
  batch,
  section: 'items',
  items: [item],
  feeds: [],
  nextCursor: 'items-position_1',
};
const feedPage = {
  batch,
  section: 'feeds',
  items: [],
  feeds: [feed],
  nextCursor: 'feeds-position_1',
};
const response = (body: unknown) => ({ kind: 'response', body }) as const;

function begin(
  state: JumiaCachedHistoryPageState,
  section: 'items' | 'feeds',
  cursor: string | null = null
) {
  const started = beginJumiaCachedHistoryPage(state, section, cursor);
  if (!started) throw new Error('Expected a page request');
  return started;
}

function withFirstItemsPage() {
  const first = begin(resetJumiaCachedHistoryPages(scope), 'items');
  return settleJumiaCachedHistoryPage(
    first.state,
    first.request,
    response(itemPage)
  );
}

describe('cached Jumia history page state', () => {
  it('rejects a delayed response for a superseded same-batch request', () => {
    const first = begin(resetJumiaCachedHistoryPages(scope), 'items');
    const retry = begin(first.state, 'items');
    expect(retry.request).toEqual(first.request);
    expect(retry.request).not.toBe(first.request);
    expect(
      settleJumiaCachedHistoryPage(
        retry.state,
        first.request,
        response(itemPage)
      )
    ).toBe(retry.state);
    expect(
      settleJumiaCachedHistoryPage(
        retry.state,
        { ...retry.request },
        response(itemPage)
      )
    ).toBe(retry.state);

    const loaded = settleJumiaCachedHistoryPage(
      retry.state,
      retry.request,
      response(itemPage)
    );
    expect(loaded.items).toMatchObject({
      status: 'cached',
      nextCursor: 'items-position_1',
      pending: null,
    });
    expect(
      settleJumiaCachedHistoryPage(loaded, retry.request, { kind: 'failed' })
    ).toBe(loaded);
  });

  it('appends only the advertised position in each stream without enriching item status', () => {
    const first = begin(resetJumiaCachedHistoryPages(scope), 'items');
    const feeds = begin(first.state, 'feeds');
    expect(feeds.request).toMatchObject({
      ...scope,
      section: 'feeds',
      cursor: null,
    });
    const withFeeds = settleJumiaCachedHistoryPage(
      feeds.state,
      feeds.request,
      response(feedPage)
    );
    const both = settleJumiaCachedHistoryPage(
      withFeeds,
      first.request,
      response(itemPage)
    );
    expect(both.feeds.pages[0]?.feeds[0]?.receipt).toEqual({
      kind: 'recorded',
      feedId: 'saved-receipt',
    });
    expect(both.items.pages[0]?.rows[0]).toMatchObject({
      batchFeedId: feed.id,
      submission: { label: 'Submission unknown' },
      receipt: { kind: 'unknown' },
    });
    expect(
      beginJumiaCachedHistoryPage(both, 'items', 'feeds-position_1')
    ).toBeNull();
    expect(
      beginJumiaCachedHistoryPage(both, 'feeds', 'items-position_1')
    ).toBeNull();
    expect(beginJumiaCachedHistoryPage(both, 'items', null)).toBeNull();

    const continuation = begin(both, 'items', 'items-position_1');
    const terminal = settleJumiaCachedHistoryPage(
      continuation.state,
      continuation.request,
      response({ ...itemPage, items: [olderItem], nextCursor: null })
    );
    expect(
      terminal.items.pages.flatMap((page) => page.rows.map((row) => row.id))
    ).toEqual([item.id, olderItem.id]);
    expect(terminal.items.nextCursor).toBeNull();
    expect(terminal.feeds).toBe(both.feeds);
    expect(beginJumiaCachedHistoryPage(terminal, 'items', null)).toBeNull();
  });

  it('keeps an empty terminal page distinct from unloaded history', () => {
    const first = begin(resetJumiaCachedHistoryPages(scope), 'items');
    const terminal = settleJumiaCachedHistoryPage(
      first.state,
      first.request,
      response({ ...itemPage, items: [], nextCursor: null })
    );
    expect(terminal.items).toMatchObject({
      status: 'cached',
      nextCursor: null,
      pages: [{ rows: [], counts: { original: 60, cancelled: 3 } }],
    });
    expect(terminal.feeds).toMatchObject({ status: 'unloaded', pages: [] });
  });

  it.each([
    ['wrong batch', { ...feedPage, batch: { ...batch, id: item.id } }],
    [
      'wrong destination',
      { ...feedPage, batch: { ...batch, businessClientCode: 'other-ng' } },
    ],
    [
      'wrong integration',
      { ...feedPage, batch: { ...batch, integrationId: item.id } },
    ],
    ['wrong stream', itemPage],
    ['mixed streams', { ...feedPage, items: [item] }],
    [
      'other stream continuation',
      { ...feedPage, nextCursor: 'items-position_1' },
    ],
  ])('rejects a feed response with %s without replacing the items history', (_case, payload) => {
    const before = withFirstItemsPage();
    const load = begin(before, 'feeds');
    const rejected = settleJumiaCachedHistoryPage(
      load.state,
      load.request,
      response(payload)
    );
    expect(rejected.feeds).toMatchObject({
      pages: [],
      status: 'unavailable',
      issue: 'invalid-page',
      pending: null,
    });
    expect(rejected.items).toBe(before.items);
  });

  it.each([
    ['repeated row', { ...itemPage, nextCursor: 'items-position_2' }],
    [
      'duplicate within the page',
      { ...itemPage, items: [olderItem, olderItem], nextCursor: null },
    ],
    ['repeated continuation', { ...itemPage, items: [olderItem] }],
    [
      'empty page claiming a continuation',
      { ...itemPage, items: [], nextCursor: 'items-position_2' },
    ],
  ])('rejects a continuation with %s without advancing or clearing saved rows', (_case, payload) => {
    const before = withFirstItemsPage();
    const next = begin(before, 'items', 'items-position_1');
    const rejected = settleJumiaCachedHistoryPage(
      next.state,
      next.request,
      response(payload)
    );
    expect(rejected.items).toMatchObject({
      status: 'stale',
      issue: 'invalid-page',
      nextCursor: 'items-position_1',
      pending: null,
    });
    expect(rejected.items.pages).toBe(before.items.pages);
  });

  it('retains saved rows as stale through a failed load and a pending retry', () => {
    const before = withFirstItemsPage();
    const next = begin(before, 'items', 'items-position_1');
    const failed = settleJumiaCachedHistoryPage(next.state, next.request, {
      kind: 'failed',
    });
    const retry = begin(failed, 'items', 'items-position_1');
    expect(retry.state.items).toMatchObject({
      status: 'stale',
      issue: 'request-failed',
      pages: before.items.pages,
      pending: retry.request,
    });
    const recovered = settleJumiaCachedHistoryPage(
      retry.state,
      retry.request,
      response({ ...itemPage, items: [], nextCursor: null })
    );
    expect(recovered.items).toMatchObject({
      status: 'cached',
      issue: null,
      nextCursor: null,
    });
    expect(recovered.items.pages[0]).toBe(before.items.pages[0]);
  });

  it('reaches row 501 in a new bounded rendered window without forgetting earlier disputes or identity checks', () => {
    let state = resetJumiaCachedHistoryPages(scope);
    const large = { ...itemPage, batch: { ...batch, totalItems: 2_000 } };
    const at = (index: number) => ({
      ...item,
      id: `50000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    });
    for (let i = 1; i <= 10; i += 1) {
      const next = begin(state, 'items', i === 1 ? null : `cursor_${i - 1}`);
      state = settleJumiaCachedHistoryPage(
        next.state,
        next.request,
        response({
          ...large,
          items: Array.from({ length: 50 }, (_, j) => at((i - 1) * 50 + j + 1)),
          ...(i === 1 && {
            protectedHistory: {
              batchId: scope.batchId,
              observedAt: createdAt,
              attempted: 1,
              receipted: 0,
              unresolved: 1,
              disputed: 1,
              disputes: [feed.id],
            },
          }),
          nextCursor: `cursor_${i}`,
        })
      );
    }
    expect(state.items).toMatchObject({
      status: 'cached',
      nextCursor: 'cursor_10',
    });
    expect(state.items.pages).toHaveLength(10);
    const next = begin(state, 'items', 'cursor_10');
    const latestItem = at(501);
    const later = settleJumiaCachedHistoryPage(
      next.state,
      next.request,
      response({ ...large, items: [latestItem], nextCursor: 'cursor_11' })
    );
    expect(later.items).toMatchObject({
      pages: [{ rows: [latestItem] }],
      discardedRows: 500,
      nextCursor: 'cursor_11',
    });
    const replay = begin(later, 'items', 'cursor_11');
    expect(
      settleJumiaCachedHistoryPage(
        replay.state,
        replay.request,
        response({
          ...large,
          items: [at(1)],
          nextCursor: null,
        })
      ).items.issue
    ).toBe('invalid-page');
    expect(protectedEvidence(later).disputedFeedIds.has(feed.id)).toBe(true);
    expect(beginJumiaCachedHistoryPage(state, 'feeds', null)).not.toBeNull();
  });

  it.each([
    scope,
    { ...scope, merchantId: item.id },
    { ...scope, batchId: item.id },
  ])('clears both streams and invalidates outstanding requests on explicit reset ($merchantId/$batchId)', (selection) => {
    const before = withFirstItemsPage();
    const outstanding = begin(before, 'feeds');
    const reset = resetJumiaCachedHistoryPages(selection);
    const current = begin(reset, 'feeds');
    expect(current.state.items).toMatchObject({
      status: 'unloaded',
      pages: [],
    });
    expect(current.state.feeds).toMatchObject({
      status: 'unloaded',
      pages: [],
    });
    expect(
      settleJumiaCachedHistoryPage(
        current.state,
        outstanding.request,
        response(feedPage)
      )
    ).toBe(current.state);
  });
});
