import {
  CHUNK_SIZE,
  fetchAllEventAttemptIds,
  type QuizFinalizationClient,
} from './quiz-edge-auto-publish-queries';
import {
  loadDurableCursor,
  pushEventPrivacyStateIfChanged,
  saveDurableCursor,
} from './quiz-edge-sync-cursor';

export async function refreshMaterializedEventPrivacy(params: {
  client: QuizFinalizationClient;
  eventId: string;
  merchantId: string;
  retentionExpiresAtMs?: number;
  publishedStatus?: 'completed' | 'cancelled';
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}): Promise<boolean> {
  if (params.publishedStatus) {
    const ok = await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      publishedStatus: params.publishedStatus,
      cacheKeySuffix: 'publish_gate',
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
    if (!ok) return false;
  }

  const suppressionsRes = await fetchAllEventAttemptIds(
    params.client,
    'quiz_leaderboard_identity_suppressions',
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

  let lastId = cursorLoad.cursor;
  let reachedEnd = false;
  let incomplete = false;

  for (;;) {
    if (params.remainingBudgetMs() <= 0) {
      incomplete = true;
      break;
    }
    let query = params.client
      .from('customers')
      .select('id')
      .eq('merchant_id', params.merchantId)
      .not('deleted_at', 'is', null)
      .order('id', { ascending: true })
      .limit(CHUNK_SIZE);
    if (lastId) {
      query = query.gt('id', lastId);
    }
    const { data: rows, error } = await query;
    if (error || !rows) {
      incomplete = true;
      break;
    }
    const deletedIds = rows
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (deletedIds.length > 0) {
      const ok = await pushEventPrivacyStateIfChanged({
        workerUrl: params.workerUrl,
        coordinatorSecret: params.coordinatorSecret,
        eventId: params.eventId,
        suppressedAttemptIds: [],
        deletedCustomerIds: deletedIds,
        mode: 'append',
        retentionExpiresAtMs: params.retentionExpiresAtMs,
        cacheKeySuffix: `deleted:${lastId ?? 'start'}`,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.remainingBudgetMs(),
      });
      if (!ok) {
        incomplete = true;
        break;
      }
      lastId = deletedIds[deletedIds.length - 1] ?? lastId;
    }
    if (rows.length < CHUNK_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  await saveDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    cursor: reachedEnd ? null : lastId,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  return !incomplete;
}
