import {
  parseFinalizedEventCursor,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';
import {
  CHUNK_SIZE,
  fetchEventPrivacySuppressionIds,
  type QuizFinalizationClient,
  revalidateEventForEdgeActivation,
} from './quiz-edge-auto-publish-queries';
import {
  loadDurableCursor,
  pushEventPrivacyStateIfChanged,
  saveDurableCursor,
} from './quiz-edge-sync-cursor';

interface PrivacyRefreshParams {
  client: QuizFinalizationClient;
  eventId: string;
  merchantId: string;
  manifestSettlement?: boolean;
  retentionExpiresAtMs?: number;
  publishedStatus?: 'completed' | 'cancelled';
  publishedAtMs?: number;
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}

export async function refreshMaterializedEventPrivacy(
  params: PrivacyRefreshParams
): Promise<boolean> {
  if (params.publishedStatus === 'cancelled') {
    const ok = await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      publishedStatus: 'cancelled',
      publishedAtMs: params.publishedAtMs,
      cacheKeySuffix: 'publish_gate',
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
    if (!ok) return false;
  }

  const suppressionsRes = await fetchEventPrivacySuppressionIds(params);
  if (!suppressionsRes.ok) return false;
  if (suppressionsRes.ids.size > 0) {
    const ok = await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: Array.from(suppressionsRes.ids),
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      cacheKeySuffix: 'suppressions',
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
    if (!ok) return false;
  }

  const softScan = await scanCustomerDeletions(params, 'deleted', (cursor) =>
    readSoftDeletedCustomers(params, cursor)
  );
  if (!softScan) return false;

  const tombstoneScan = await scanCustomerDeletions(
    params,
    'tombstone',
    (cursor) => readHardDeletedCustomerTombstones(params, cursor)
  );
  if (!tombstoneScan) return false;
  if (!(await tombstoneScan.finish())) return false;

  if (params.publishedStatus === 'completed') {
    const publishedOk = await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      publishedStatus: 'completed',
      publishedAtMs: params.publishedAtMs,
      cacheKeySuffix: 'publish_gate',
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
    if (!publishedOk) return false;
  }

  return softScan.finish();
}

type CustomerDeletionPage =
  | { ids: string[]; tail: string | null; reachedEnd: boolean }
  | 'error';

async function readSoftDeletedCustomers(
  params: PrivacyRefreshParams,
  cursor: string | null
): Promise<CustomerDeletionPage> {
  let query = params.client
    .from('customers')
    .select('id, deleted_at', { count: 'exact' })
    .eq('merchant_id', params.merchantId)
    .not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: true })
    .order('id', { ascending: true });
  const parsed = parseFinalizedEventCursor(cursor);
  if (parsed) {
    query = query.or(
      `deleted_at.gt.${parsed.updatedAt},and(deleted_at.eq.${parsed.updatedAt},id.gt.${parsed.id})`
    );
  }
  const { data: rows, error, count } = await query.limit(CHUNK_SIZE);
  if (error || !rows) return 'error';
  return parseDeletionPage(rows, count, 'id');
}

async function readHardDeletedCustomerTombstones(
  params: PrivacyRefreshParams,
  cursor: string | null
): Promise<CustomerDeletionPage> {
  const untyped = params.client as unknown as UntypedTableClient;
  let query = untyped
    .from('quiz_deleted_customer_tombstones')
    .select('customer_id, deleted_at', { count: 'exact' })
    .eq('merchant_id', params.merchantId)
    .order('deleted_at', { ascending: true })
    .order('customer_id', { ascending: true });
  const parsed = parseFinalizedEventCursor(cursor);
  if (parsed) {
    query = query.or(
      `deleted_at.gt.${parsed.updatedAt},and(deleted_at.eq.${parsed.updatedAt},customer_id.gt.${parsed.id})`
    );
  }
  const { data: rows, error, count } = await query.limit(CHUNK_SIZE);
  if (error || !rows) return 'error';
  return parseDeletionPage(rows, count, 'customer_id');
}

function parseDeletionPage(
  rows: unknown[],
  count: number | null | undefined,
  idColumn: 'id' | 'customer_id'
): CustomerDeletionPage {
  // The API can return fewer rows than requested. Check the exact count so a
  // truncated response cannot skip deletions or clear a resume cursor.
  if (
    typeof count !== 'number' ||
    !Number.isSafeInteger(count) ||
    count < rows.length ||
    (count > 0 && rows.length === 0)
  )
    return 'error';

  const ids: string[] = [];
  let tail: string | null = null;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') return 'error';
    const row = raw as Record<string, unknown>;
    const id = row[idColumn];
    const timestamp = row.deleted_at;
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      typeof timestamp !== 'string' ||
      !Number.isFinite(Date.parse(timestamp))
    )
      return 'error';
    ids.push(id);
    tail = `${timestamp}|${id}`;
  }
  return { ids, tail, reachedEnd: count === ids.length };
}

async function scanCustomerDeletions(
  params: PrivacyRefreshParams,
  stream: 'deleted' | 'tombstone',
  readPage: (cursor: string | null) => Promise<CustomerDeletionPage>
): Promise<{ finish: () => Promise<boolean> } | null> {
  if (params.remainingBudgetMs() <= 0) return null;
  const root = await readPage(null);
  if (root === 'error' || params.remainingBudgetMs() <= 0) return null;
  const complete = { finish: () => Promise.resolve(true) };

  function pushPage(ids: string[], cursor: string | null) {
    return ids.length === 0
      ? Promise.resolve(true)
      : pushEventPrivacyStateIfChanged({
          workerUrl: params.workerUrl,
          coordinatorSecret: params.coordinatorSecret,
          eventId: params.eventId,
          suppressedAttemptIds: [],
          deletedCustomerIds: ids,
          mode: 'append',
          retentionExpiresAtMs: params.retentionExpiresAtMs,
          cacheKeySuffix: `${stream}:${cursor ?? 'start'}`,
          fetchImpl: params.fetchImpl,
          timeoutMs: params.remainingBudgetMs(),
        });
  }

  // A complete root page applies all current deletions on every sweep. An
  // incomplete page uses the durable cursor and wraps to the root after the
  // scan finishes.
  if (root.reachedEnd)
    return (await pushPage(root.ids, null)) ? complete : null;

  const prefix = stream === 'deleted' ? 'del_' : 'pdt_';
  const cursorParams = {
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: prefix + params.eventId.replace(/[^a-z0-9]/gi, '').slice(0, 24),
    fetchImpl: params.fetchImpl,
  };
  const cursorLoad = await loadDurableCursor({
    ...cursorParams,
    timeoutMs: params.remainingBudgetMs(),
  });
  if (!cursorLoad.ok || params.remainingBudgetMs() <= 0) return null;

  let cursor = cursorLoad.cursor;
  let reachedEnd = false;
  let page = cursor === null ? root : await readPage(cursor);

  for (;;) {
    if (
      page === 'error' ||
      params.remainingBudgetMs() <= 0 ||
      !(await pushPage(page.ids, cursor))
    )
      break;
    cursor = page.tail ?? cursor;
    if (page.reachedEnd) {
      reachedEnd = true;
      break;
    }
    if (params.remainingBudgetMs() <= 0) break;
    page = await readPage(cursor);
  }

  const save = (next: string | null) =>
    saveDurableCursor({
      ...cursorParams,
      cursor: next,
      timeoutMs: params.remainingBudgetMs(),
    });
  if (reachedEnd) return { finish: () => save(null) };
  await save(cursor);
  return null;
}

export async function revalidateAndRefreshBeforeActivation(
  params: PrivacyRefreshParams & {
    retentionExpiresAtMs: number;
    targetPublishedStatus: 'completed' | 'cancelled';
  }
): Promise<boolean> {
  if (params.targetPublishedStatus === 'completed') {
    const fresh = await revalidateEventForEdgeActivation(
      params.client,
      params.eventId
    );
    if (fresh !== 'completed') {
      await refreshMaterializedEventPrivacy({
        ...params,
        publishedStatus: 'cancelled',
      });
      return false;
    }
  }
  return refreshMaterializedEventPrivacy(params);
}
