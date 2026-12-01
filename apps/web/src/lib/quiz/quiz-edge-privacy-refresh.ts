import {
  CHUNK_SIZE,
  type QuizFinalizationClient,
  resolveCustomerUserIds,
} from './quiz-edge-auto-publish-client';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import {
  loadDurableCursor,
  pushEventPrivacyStateIfChanged,
  saveDurableCursor,
} from './quiz-edge-sync-cursor';

export async function refreshMaterializedEventPrivacy(params: {
  client: QuizFinalizationClient;
  untyped: UntypedTableClient;
  eventId: string;
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}): Promise<void> {
  const { data: suppressions, error: suppressionsError } = await params.client
    .from('quiz_leaderboard_identity_suppressions')
    .select('attempt_id')
    .eq('event_id', params.eventId);
  if (!suppressionsError && suppressions && suppressions.length > 0) {
    await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: suppressions
        .map((row) => row.attempt_id)
        .filter((id): id is string => Boolean(id)),
      deletedCustomerIds: [],
      mode: 'append',
      cacheKeySuffix: 'suppressions',
      fetchImpl: params.fetchImpl,
      timeoutMs: params.remainingBudgetMs(),
    });
  }

  const cursorKey = `priv_${params.eventId.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;
  const cursorLoad = await loadDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
  if (!cursorLoad.ok) return;

  const parsedOffset = cursorLoad.cursor
    ? Number.parseInt(cursorLoad.cursor, 10)
    : 0;
  let offset =
    Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
  let reachedEnd = false;

  for (;;) {
    if (params.remainingBudgetMs() <= 0) break;
    const { data: rawPage, error: pageError } = await params.untyped
      .from('quiz_event_results_v2')
      .select('customer_id')
      .eq('event_id', params.eventId)
      .order('rank', { ascending: true })
      .range(offset, offset + CHUNK_SIZE - 1);
    if (pageError || !rawPage) break;
    const rows = rawPage as Array<{ customer_id: string }>;
    const resolved = await resolveCustomerUserIds(
      params.client,
      rows.map((row) => row.customer_id)
    );
    if (!resolved.ok) break;
    if (resolved.deletedCustomerIds.size > 0) {
      const ok = await pushEventPrivacyStateIfChanged({
        workerUrl: params.workerUrl,
        coordinatorSecret: params.coordinatorSecret,
        eventId: params.eventId,
        suppressedAttemptIds: [],
        deletedCustomerIds: Array.from(resolved.deletedCustomerIds),
        mode: 'append',
        cacheKeySuffix: `deleted:${offset}`,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.remainingBudgetMs(),
      });
      if (!ok) break;
    }
    offset += rows.length;
    if (rows.length < CHUNK_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  await saveDurableCursor({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    key: cursorKey,
    cursor: reachedEnd ? null : String(offset),
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
}
