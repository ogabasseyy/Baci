import { adaptJumiaR2CachedHistory } from './jumia-cached-history-r2-adapter';

type Page = NonNullable<ReturnType<typeof adaptJumiaR2CachedHistory>>;
type Section = Page['section'];
type ItemPage = Extract<Page, { section: 'items' }>;
type FeedPage = Extract<Page, { section: 'feeds' }>;
type Scope = Readonly<{ merchantId: string; batchId: string }>;
type PageFailure = 'request-failed' | 'invalid-page';

// One bounded view, not proof that the provider or cached history is complete.
const MAX_PAGES_PER_SECTION = 10;

/**
 * Use the exact request object returned by begin to settle its I/O. The object
 * is an in-memory generation, not a credential or a serializable request ID.
 */
export type JumiaCachedHistoryPageRequest = Readonly<
  Scope & { section: Section; cursor: string | null }
>;

type Stream<T extends Page> = Readonly<{
  pages: readonly T[];
  // Undefined is not loaded; null is a terminal response for this section.
  nextCursor: string | null | undefined;
  pending: JumiaCachedHistoryPageRequest | null;
  status: 'unloaded' | 'cached' | 'unavailable' | 'stale' | 'held';
  issue: PageFailure | 'page-limit' | null;
}>;

export type JumiaCachedHistoryPageState = Readonly<{
  scope: Scope;
  items: Stream<ItemPage>;
  feeds: Stream<FeedPage>;
}>;

// Preserve R2's PostgreSQL microseconds when choosing a saved snapshot.
function savedTimestamp(value: string) {
  const fraction = (/\.(\d+)/.exec(value)?.[1] ?? '').padEnd(6, '0');
  return Date.parse(value) * 1_000 + Number(fraction.slice(3));
}

export function latestSavedPage(pages: JumiaCachedHistoryPageState) {
  return [...pages.items.pages, ...pages.feeds.pages].reduce<Page | null>(
    (prior, page) =>
      !prior ||
      savedTimestamp(page.batch.updatedAt) >
        savedTimestamp(prior.batch.updatedAt)
        ? page
        : prior,
    null
  );
}

export function protectedEvidence(pages: JumiaCachedHistoryPageState) {
  const all = [...pages.items.pages, ...pages.feeds.pages];
  const disputedFeedIds = new Set(all.flatMap((page) => page.disputedFeedIds));
  // The append-only dispute journal can supersede a saved projection without
  // touching the R2 timestamp. Do not let an older page erase a known dispute.
  const current = all.reduce<{
    counts: NonNullable<Page['protectedCounts']>;
    observed: number;
  } | null>((prior, page) => {
    const next = page.protectedCounts;
    const stamp = page.protectedObservedAt;
    if (!next || !stamp) return prior;
    const observed = savedTimestamp(stamp);
    return !prior ||
      next.disputed > prior.counts.disputed ||
      (next.disputed === prior.counts.disputed && observed > prior.observed)
      ? { counts: next, observed }
      : prior;
  }, null);
  return { counts: current?.counts ?? null, disputedFeedIds };
}

function emptyStream<T extends Page>(): Stream<T> {
  return {
    pages: [],
    nextCursor: undefined,
    pending: null,
    status: 'unloaded',
    issue: null,
  };
}

/** Start over on selection changes or an explicit reload, even for the same batch. */
export function resetJumiaCachedHistoryPages({
  merchantId,
  batchId,
}: Scope): JumiaCachedHistoryPageState {
  return {
    scope: {
      merchantId: merchantId.toLowerCase(),
      batchId: batchId.toLowerCase(),
    },
    items: emptyStream(),
    feeds: emptyStream(),
  };
}

/** Issue the first page or the exact advertised continuation for one section. */
export function beginJumiaCachedHistoryPage(
  state: JumiaCachedHistoryPageState,
  section: Section,
  cursor: string | null
): {
  state: JumiaCachedHistoryPageState;
  request: JumiaCachedHistoryPageRequest;
} | null {
  const stream = state[section];
  if (
    stream.status === 'held' ||
    stream.nextCursor === null ||
    cursor !== (stream.nextCursor ?? null)
  ) {
    return null;
  }

  const request = Object.freeze({ ...state.scope, section, cursor });
  return {
    state: { ...state, [section]: { ...stream, pending: request } },
    request,
  };
}

function rowIds(page: Page) {
  return (page.section === 'items' ? page.rows : page.feeds).map(
    (row) => row.id
  );
}

function canAppendPage(state: JumiaCachedHistoryPageState, page: Page) {
  const firstPage = state.items.pages[0] ?? state.feeds.pages[0];
  if (
    firstPage &&
    (page.batch.integrationId !== firstPage.batch.integrationId ||
      page.batch.businessClientCode !== firstPage.batch.businessClientCode ||
      page.batch.countryCode !== firstPage.batch.countryCode)
  ) {
    return false;
  }

  const ids = rowIds(page);
  const nextCursor = page.nextCursor;
  // R2 only supplies a continuation when there is a last included row.
  if (
    nextCursor !== null &&
    (!ids.length ||
      state.items.pages.some((prior) => prior.nextCursor === nextCursor) ||
      state.feeds.pages.some((prior) => prior.nextCursor === nextCursor))
  ) {
    return false;
  }

  const seen = new Set(state[page.section].pages.flatMap(rowIds));
  for (const id of ids) {
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function appendPage<T extends Page>(stream: Stream<T>, page: T): Stream<T> {
  const pages = [...stream.pages, page];
  const held =
    pages.length >= MAX_PAGES_PER_SECTION && page.nextCursor !== null;
  return {
    pages,
    nextCursor: page.nextCursor,
    pending: null,
    status: held ? 'held' : 'cached',
    issue: held ? 'page-limit' : null,
  };
}

function markFailure(
  state: JumiaCachedHistoryPageState,
  section: Section,
  issue: PageFailure
): JumiaCachedHistoryPageState {
  const stream = state[section];
  return {
    ...state,
    [section]: {
      ...stream,
      pending: null,
      status: stream.pages.length ? 'stale' : 'unavailable',
      issue,
    },
  };
}

/**
 * Apply an outcome only for the section's latest issued request. Future I/O
 * must use the authorized R2 route with the request's exact merchant, batch,
 * section and cursor: its JSON does not echo the merchant or incoming cursor.
 * The adapter keeps item and feed observations separate on every page.
 */
export function settleJumiaCachedHistoryPage(
  state: JumiaCachedHistoryPageState,
  request: JumiaCachedHistoryPageRequest,
  outcome: { kind: 'response'; body: unknown } | { kind: 'failed' }
): JumiaCachedHistoryPageState {
  if (state[request.section].pending !== request) return state;
  if (outcome.kind === 'failed') {
    return markFailure(state, request.section, 'request-failed');
  }

  const page = adaptJumiaR2CachedHistory(outcome.body, {
    batchId: request.batchId,
    section: request.section,
  });
  if (!page || !canAppendPage(state, page)) {
    return markFailure(state, request.section, 'invalid-page');
  }

  return page.section === 'items'
    ? { ...state, items: appendPage(state.items, page) }
    : { ...state, feeds: appendPage(state.feeds, page) };
}
