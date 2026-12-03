import {
  parseFinalizedEventCursor,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';
import {
  CHUNK_SIZE,
  fetchAllEventAttemptIds,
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

  const suppressionsRes = await fetchAllEventAttemptIds(
    params.client,
    params.manifestSettlement
      ? 'quiz_edge_effective_identity_suppressions'
      : 'quiz_leaderboard_identity_suppressions',
    params.eventId
  );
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

  // Resumable keyset scan of merchant-wide soft-deleted customers so both
  // deleted participants and deleted nonparticipants are revoked on edge shards.
  const cursorKey = `del_${params.eventId.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;
  const cursorLoad = await loadDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  if (!cursorLoad.ok) return false;

  let lastCursor = cursorLoad.cursor;
  let reachedEnd = false;
  let incomplete = false;

  for (;;) {
    if (params.remainingBudgetMs() <= 0) {
      incomplete = true;
      break;
    }
    let query = params.client
      .from('customers')
      .select('id, deleted_at')
      .eq('merchant_id', params.merchantId)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: true })
      .order('id', { ascending: true });
    const parsed = parseFinalizedEventCursor(lastCursor);
    if (parsed) {
      query = query.or(
        `deleted_at.gt.${parsed.updatedAt},and(deleted_at.eq.${parsed.updatedAt},id.gt.${parsed.id})`
      );
    }
    const { data: rows, error } = await query.limit(CHUNK_SIZE);
    if (error || !rows) {
      incomplete = true;
      break;
    }
    const deletedRows = rows.filter(
      (row): row is { id: string; deleted_at: string } =>
        typeof row.id === 'string' &&
        row.id.length > 0 &&
        typeof row.deleted_at === 'string' &&
        row.deleted_at.length > 0
    );
    const deletedIds = deletedRows.map((row) => row.id);
    if (deletedIds.length > 0) {
      const ok = await pushEventPrivacyStateIfChanged({
        workerUrl: params.workerUrl,
        coordinatorSecret: params.coordinatorSecret,
        eventId: params.eventId,
        suppressedAttemptIds: [],
        deletedCustomerIds: deletedIds,
        mode: 'append',
        retentionExpiresAtMs: params.retentionExpiresAtMs,
        cacheKeySuffix: `deleted:${lastCursor ?? 'start'}`,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.remainingBudgetMs(),
      });
      if (!ok) {
        incomplete = true;
        break;
      }
      const tail = deletedRows[deletedRows.length - 1];
      if (tail) {
        lastCursor = `${tail.deleted_at}|${tail.id}`;
      }
    }
    if (rows.length < CHUNK_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  if (incomplete) {
    await saveDurableCursor({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      key: cursorKey,
      cursor: lastCursor,
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
    return false;
  }

  const tombstoneOk = await scanHardDeletedCustomerTombstones(params);
  if (!tombstoneOk) return false;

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

  await saveDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    cursor: reachedEnd ? null : lastCursor,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  return true;
}

async function scanHardDeletedCustomerTombstones(
  params: PrivacyRefreshParams
): Promise<boolean> {
  const cursorKey = `pdt_${params.eventId.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;
  const cursorLoad = await loadDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  if (!cursorLoad.ok) return false;
  const untyped = params.client as unknown as UntypedTableClient;
  let lastCursor = cursorLoad.cursor;
  let reachedEnd = false;
  let incomplete = false;
  for (;;) {
    if (params.remainingBudgetMs() <= 0) {
      incomplete = true;
      break;
    }
    let queryResult: { data: unknown[] | null; error: unknown };
    try {
      let query = untyped
        .from('quiz_deleted_customer_tombstones')
        .select('customer_id, deleted_at')
        .eq('merchant_id', params.merchantId)
        .order('deleted_at', { ascending: true })
        .order('customer_id', { ascending: true });
      const parsed = parseFinalizedEventCursor(lastCursor);
      if (parsed) {
        query = query.or(
          `deleted_at.gt.${parsed.updatedAt},and(deleted_at.eq.${parsed.updatedAt},customer_id.gt.${parsed.id})`
        );
      }
      queryResult = await query.limit(CHUNK_SIZE);
    } catch {
      return true;
    }
    if ((queryResult.error as { code?: string } | null)?.code === '42P01')
      return true;
    if (queryResult.error || !queryResult.data) {
      incomplete = true;
      break;
    }
    const rows = queryResult.data.filter(
      (row): row is { customer_id: string; deleted_at: string } =>
        typeof (row as { customer_id?: unknown }).customer_id === 'string' &&
        typeof (row as { deleted_at?: unknown }).deleted_at === 'string'
    );
    const ids = rows.map((row) => row.customer_id);
    if (ids.length > 0) {
      const ok = await pushEventPrivacyStateIfChanged({
        workerUrl: params.workerUrl,
        coordinatorSecret: params.coordinatorSecret,
        eventId: params.eventId,
        suppressedAttemptIds: [],
        deletedCustomerIds: ids,
        mode: 'append',
        retentionExpiresAtMs: params.retentionExpiresAtMs,
        cacheKeySuffix: `tombstone:${lastCursor ?? 'start'}`,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.remainingBudgetMs(),
      });
      if (!ok) {
        incomplete = true;
        break;
      }
      const tail = rows[rows.length - 1];
      if (tail) lastCursor = `${tail.deleted_at}|${tail.customer_id}`;
    }
    if (queryResult.data.length < CHUNK_SIZE) {
      reachedEnd = true;
      break;
    }
  }
  await saveDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    cursor: reachedEnd ? null : lastCursor,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  return !incomplete;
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
