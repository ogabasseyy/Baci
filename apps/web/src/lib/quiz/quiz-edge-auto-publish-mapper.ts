import { createHash } from 'node:crypto';

export interface UntypedSelectBuilder {
  abortSignal(signal: AbortSignal): UntypedSelectBuilder;
  eq(column: string, value: unknown): UntypedSelectBuilder;
  in(column: string, values: readonly unknown[]): UntypedSelectBuilder;
  gt(column: string, value: unknown): UntypedSelectBuilder;
  gte(column: string, value: unknown): UntypedSelectBuilder;
  or(filters: string): UntypedSelectBuilder;
  order(column: string, options: { ascending: boolean }): UntypedSelectBuilder;
  limit(count: number): Promise<{
    data: unknown[] | null;
    error: unknown;
    count?: number | null;
  }>;
  range(
    from: number,
    to: number
  ): Promise<{
    data: unknown[] | null;
    error: unknown;
    count?: number | null;
  }>;
}

export interface UntypedTableClient {
  from(table: string): {
    select(
      columns: string,
      options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
    ): UntypedSelectBuilder;
  };
}

export interface FinalizedEdgeEventRow {
  id: string;
  merchant_id: string;
  mode: string;
  status: string;
  finalization_state?: string | null;
  admission_settlement_version?: string | null;
  ends_at: string;
  edge_persisted_close_at?: string | null;
  updated_at?: string | null;
  results_published_at?: string | null;
  question_count: number | null;
  compliance_verified?: boolean | null;
  regulatory_basis?: string | null;
  regulatory_jurisdiction?: string | null;
  regulatory_evidence_ref?: string | null;
  rules_version?: string | null;
}

const ALLOWED_LIVE_REGULATORY_BASES = new Set([
  'free_skill_competition',
  'state_permit',
  'fccpc_registration',
]);

export function isFinalizedEventRegulatoryReady(
  event: FinalizedEdgeEventRow
): boolean {
  if (event.mode !== 'live') return true;
  if (event.compliance_verified !== true) return false;
  if (
    typeof event.regulatory_basis !== 'string' ||
    !ALLOWED_LIVE_REGULATORY_BASES.has(event.regulatory_basis)
  ) {
    return false;
  }
  const jLen = event.regulatory_jurisdiction?.trim().length ?? 0;
  const eLen = event.regulatory_evidence_ref?.trim().length ?? 0;
  const rLen = event.rules_version?.trim().length ?? 0;
  return jLen >= 2 && jLen <= 100 && eLen >= 3 && eLen <= 240 && rLen > 0;
}

export interface MaterializedResultRow {
  attempt_id: string;
  customer_id: string;
  leaderboard_username: string | null;
  rank: number;
  score: number;
  attempt_status: string;
  submitted_at: string | null;
  total_time_seconds: number | null;
}

export interface Top100Entry {
  attemptId: string;
  customerId: string;
  userId: string;
  leaderboardUsername: string;
  rank: number;
  score: number;
  status: string;
  submittedAtMs: number | null;
  totalTimeSeconds: number | null;
}

export async function loadTop100ForResume(
  untyped: UntypedTableClient,
  eventId: string,
  suppressedAttemptIds: Set<string>,
  resolveUsers: (
    customerIds: readonly string[]
  ) => Promise<
    | { ok: true; map: Map<string, string>; deletedCustomerIds: Set<string> }
    | { ok: false }
  >
): Promise<
  { ok: true; top100: Top100Entry[]; participantCount: number } | { ok: false }
> {
  const { data, error, count } = await untyped
    .from('quiz_event_results_v2')
    .select(
      'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
      { count: 'exact' }
    )
    .eq('event_id', eventId)
    .order('rank', { ascending: true })
    .range(0, 99);
  if (error || !data) return { ok: false };
  const topRows = data as MaterializedResultRow[];
  const topUsers = await resolveUsers(topRows.map((row) => row.customer_id));
  if (!topUsers.ok) return { ok: false };
  return {
    ok: true,
    top100: mapTop100Entries(
      eventId,
      topRows,
      topUsers.map,
      topUsers.deletedCustomerIds,
      suppressedAttemptIds
    ),
    participantCount: typeof count === 'number' ? count : topRows.length,
  };
}

/**
 * Mirrors `private.quiz_public_leaderboard_alias(event_id, customer_id)` and
 * edge `quizPublicLeaderboardAlias`: `'Player-' || upper(substr(sha256(event_id || ':' || customer_id), 1, 8))`.
 */
export function computeQuizPublicLeaderboardAlias(
  eventId: string,
  customerId: string
): string {
  const digest = createHash('sha256')
    .update(`${eventId}:${customerId}`)
    .digest('hex');
  return `Player-${digest.slice(0, 8).toUpperCase()}`;
}

export function resolvePublicLeaderboardName(
  eventId: string,
  row: MaterializedResultRow,
  deletedCustomerIds: Set<string>,
  suppressedAttemptIds: Set<string>
): string {
  const trimmed = row.leaderboard_username?.trim() ?? '';
  if (
    !trimmed ||
    deletedCustomerIds.has(row.customer_id) ||
    suppressedAttemptIds.has(row.attempt_id)
  ) {
    return computeQuizPublicLeaderboardAlias(eventId, row.customer_id);
  }
  return trimmed;
}

export function mapTop100Entries(
  eventId: string,
  rows: readonly MaterializedResultRow[],
  userByCustomer: Map<string, string>,
  deletedCustomerIds: Set<string>,
  suppressedAttemptIds: Set<string>
): Top100Entry[] {
  return rows.slice(0, 100).map((row) => ({
    attemptId: row.attempt_id,
    customerId: row.customer_id,
    userId: userByCustomer.get(row.customer_id) ?? '',
    leaderboardUsername: resolvePublicLeaderboardName(
      eventId,
      row,
      deletedCustomerIds,
      suppressedAttemptIds
    ),
    rank: row.rank,
    score: row.score,
    status: row.attempt_status,
    submittedAtMs: row.submitted_at ? Date.parse(row.submitted_at) : null,
    totalTimeSeconds: row.total_time_seconds,
  }));
}

export function formatFinalizedEventCursor(event: {
  id: string;
  updated_at?: string | null;
  ends_at?: string | null;
}): string {
  const ts =
    event.updated_at?.trim() ||
    event.ends_at?.trim() ||
    '1970-01-01T00:00:00.000Z';
  return `${ts}|${event.id}`;
}

export function parseFinalizedEventCursor(
  cursor: string | null
): { updatedAt: string; id: string } | null {
  if (!cursor) return null;
  const sep = cursor.lastIndexOf('|');
  if (sep <= 0 || sep >= cursor.length - 1) return null;
  return { updatedAt: cursor.slice(0, sep), id: cursor.slice(sep + 1) };
}

export function buildEdgeEventMeta(params: {
  event: FinalizedEdgeEventRow;
  nowMs: number;
  endsAtMs: number;
  participantCount: number;
  top100: Top100Entry[];
  retentionExpiresAtMs: number;
}) {
  const parsedPublishedAt = params.event.results_published_at
    ? Date.parse(params.event.results_published_at)
    : Number.NaN;
  const publishedAtMs = Number.isFinite(parsedPublishedAt)
    ? parsedPublishedAt
    : params.nowMs;
  return {
    eventId: params.event.id,
    merchantId: params.event.merchant_id,
    mode: params.event.mode === 'live' ? 'live' : 'test',
    eventStatus: 'completed' as const,
    publishedAtMs,
    endsAtMs: Number.isFinite(params.endsAtMs) ? params.endsAtMs : params.nowMs,
    participantCount: params.participantCount,
    top100: params.top100,
    retentionExpiresAtMs: params.retentionExpiresAtMs,
  };
}

export function buildShardResultRecords(params: {
  event: FinalizedEdgeEventRow;
  rows: readonly MaterializedResultRow[];
  userByCustomer: Map<string, string>;
  deletedCustomerIds: Set<string>;
  suppressedAttemptIds: Set<string>;
  awardAttemptIds: Set<string>;
  totalQuestions: number;
  nowMs: number;
  retentionExpiresAtMs: number;
}) {
  return params.rows
    .map((row) => {
      const userId = params.userByCustomer.get(row.customer_id);
      if (!userId) return null;
      return {
        eventId: params.event.id,
        merchantId: params.event.merchant_id,
        attemptId: row.attempt_id,
        userId,
        customerId: row.customer_id,
        leaderboardUsername: resolvePublicLeaderboardName(
          params.event.id,
          row,
          params.deletedCustomerIds,
          params.suppressedAttemptIds
        ),
        rank: row.rank,
        score: row.score,
        totalQuestions: params.totalQuestions,
        attemptStatus: row.attempt_status,
        submittedAtMs: row.submitted_at
          ? Date.parse(row.submitted_at)
          : params.nowMs,
        totalTimeSeconds: row.total_time_seconds ?? 0,
        hasAward: params.awardAttemptIds.has(row.attempt_id),
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      };
    })
    .filter((rec): rec is NonNullable<typeof rec> => rec !== null);
}
