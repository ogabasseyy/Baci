import {
  beginJumiaCachedHistoryPage,
  type JumiaCachedHistoryPageState,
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
const olderItem = {
  ...item,
  id: '50000000-0000-4000-8000-000000000004',
};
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

export const historyPageFixture = {
  batch,
  begin,
  createdAt,
  feed,
  feedPage,
  item,
  itemPage,
  olderItem,
  response,
  scope,
  withFirstItemsPage,
};
