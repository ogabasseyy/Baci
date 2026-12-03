import { quizV2EventSchema } from '@baci/shared/schemas';
import {
  getQuizAppAttestationModeEnv,
  getQuizPhaseEnv,
  getQuizProductionApprovedEnv,
} from './quiz-runtime-env';

export interface SnapshotGuardPolicy {
  phase: '1a' | 'production';
  productionApproved: boolean;
  appAttestationMode: 'off' | 'monitor' | 'enforce';
}

/** Reads origin quiz guard policy, failing closed if any runtime env is invalid. */
export function readSnapshotGuardPolicy(): SnapshotGuardPolicy {
  try {
    return {
      phase: getQuizPhaseEnv(),
      productionApproved: getQuizProductionApprovedEnv(),
      appAttestationMode: getQuizAppAttestationModeEnv(),
    };
  } catch {
    return {
      phase: 'production',
      productionApproved: false,
      appAttestationMode: 'enforce',
    };
  }
}

const ALLOWED_REGULATORY_BASES = new Set([
  'free_skill_competition',
  'state_permit',
  'fccpc_registration',
]);

export interface SnapshotQuizEventRow {
  id: string;
  title: string;
  mode: string;
  status: string;
  backend_mode?: string | null;
  expected_room_count?: number | null;
  compliance_verified?: boolean | null;
  regulatory_basis?: string | null;
  regulatory_jurisdiction?: string | null;
  regulatory_evidence_ref?: string | null;
  created_at?: string | null;
  starts_at: string | null;
  ends_at: string | null;
  live_window_seconds: number | null;
  max_attempts: number | null;
  maximum_play_seconds: number | null;
  question_count: number | null;
  results_published_at: string | null;
  rules_version: string | null;
  time_per_question_seconds: number | null;
  time_zone: string | null;
  settings: Record<string, unknown> | null;
}

/** Mirrors `private.quiz_live_prize_regulatory_ready_v2` in PostgreSQL. */
export function isLiveEventRegulatoryReady(row: SnapshotQuizEventRow): boolean {
  if (row.mode !== 'live' || row.compliance_verified !== true) return false;
  if (
    typeof row.regulatory_basis !== 'string' ||
    !ALLOWED_REGULATORY_BASES.has(row.regulatory_basis)
  ) {
    return false;
  }
  const jurisdictionLen = row.regulatory_jurisdiction?.trim().length ?? 0;
  const evidenceLen = row.regulatory_evidence_ref?.trim().length ?? 0;
  const rulesLen = row.rules_version?.trim().length ?? 0;
  return (
    jurisdictionLen >= 2 &&
    jurisdictionLen <= 100 &&
    evidenceLen >= 3 &&
    evidenceLen <= 240 &&
    rulesLen > 0
  );
}

/**
 * Events created before edge admission indexing went live keep origin check-in
 * so pre-existing PostgreSQL admissions can never be bypassed on edge.
 */
export const QUIZ_EDGE_CHECK_IN_CUTOFF_MS = Date.parse(
  '2026-12-03T00:00:00.000Z'
);

export interface SnapshotEventEdgeMeta {
  expectedRoomCount: number;
  maxEntrants: number | null;
  prizeApproved: boolean;
  edgeCheckInReady: boolean;
}

export function extractSnapshotEventEdgeMeta(
  row: SnapshotQuizEventRow
): SnapshotEventEdgeMeta | null {
  if (row.backend_mode !== 'edge_rooms' || row.mode !== 'live') return null;
  const roomCount = row.expected_room_count;
  if (
    typeof roomCount !== 'number' ||
    !Number.isInteger(roomCount) ||
    roomCount < 1 ||
    roomCount > 256
  ) {
    return null;
  }
  const settings =
    row.settings && typeof row.settings === 'object' ? row.settings : {};
  const rawMax = settings.max_entrants;
  let maxEntrants: number | null = null;
  if (typeof rawMax === 'string' && /^\d+$/.test(rawMax.trim())) {
    const parsed = Number.parseInt(rawMax.trim(), 10);
    if (parsed >= 1 && parsed <= 2_147_483_647) maxEntrants = parsed;
  } else if (
    typeof rawMax === 'number' &&
    Number.isInteger(rawMax) &&
    rawMax >= 1 &&
    rawMax <= 2_147_483_647
  ) {
    maxEntrants = rawMax;
  }
  const createdAtMs =
    typeof row.created_at === 'string'
      ? Date.parse(row.created_at)
      : Number.NaN;
  return {
    expectedRoomCount: roomCount,
    maxEntrants,
    prizeApproved: isLiveEventRegulatoryReady(row),
    edgeCheckInReady:
      Number.isFinite(createdAtMs) &&
      createdAtMs >= QUIZ_EDGE_CHECK_IN_CUTOFF_MS,
  };
}

function buildSnapshotEventEdgeMetaMap(
  rows: readonly SnapshotQuizEventRow[]
): Record<string, SnapshotEventEdgeMeta> {
  const map: Record<string, SnapshotEventEdgeMeta> = {};
  for (const row of rows) {
    const meta = extractSnapshotEventEdgeMeta(row);
    if (meta) map[row.id] = meta;
  }
  return map;
}

export function buildMerchantSnapshotPayload(params: {
  merchantId: string;
  merchantSlug?: unknown;
  allRows: readonly SnapshotQuizEventRow[];
  maxEvents: number;
  nowMs: number;
}) {
  const isTruncated = params.allRows.length > params.maxEvents;
  const rows = isTruncated
    ? params.allRows.slice(0, params.maxEvents)
    : params.allRows;
  const hasActiveTestEvents =
    isTruncated ||
    rows.some(
      (row) =>
        row.mode === 'test' &&
        (row.status === 'scheduled' || row.status === 'active')
    );
  const events = rows
    .map((row) => projectRowToPublicV2Event(row, params.nowMs))
    .filter((evt): evt is Record<string, unknown> => evt !== null);
  const slug =
    typeof params.merchantSlug === 'string' &&
    params.merchantSlug.trim().length > 0
      ? params.merchantSlug
      : undefined;
  return {
    merchantId: params.merchantId,
    ...(slug ? { merchantSlug: slug } : {}),
    hasActiveTestEvents,
    sourceUpdatedAtMs: params.nowMs,
    eventEdgeMeta: buildSnapshotEventEdgeMetaMap(rows),
    guardPolicy: readSnapshotGuardPolicy(),
    events,
  };
}

export function projectRowToPublicV2Event(
  row: SnapshotQuizEventRow,
  nowMs: number
): Record<string, unknown> | null {
  if (!isLiveEventRegulatoryReady(row)) return null;
  const settings =
    row.settings && typeof row.settings === 'object' ? row.settings : {};
  const str = (key: string): string | null => {
    const val = settings[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
  };
  const endsAtMs = row.ends_at ? Date.parse(row.ends_at) : Number.NaN;
  const effectiveStatus =
    Number.isFinite(endsAtMs) && endsAtMs <= nowMs && !row.results_published_at
      ? 'finalizing'
      : row.status;

  const parsed = quizV2EventSchema.safeParse({
    ...(row.backend_mode === 'edge_rooms' || row.backend_mode === 'postgres'
      ? { backendMode: row.backend_mode }
      : {}),
    contractVersion: 2,
    endsAt: row.ends_at,
    id: row.id,
    liveWindowSeconds: row.live_window_seconds,
    maxAttempts: row.max_attempts,
    maximumPlaySeconds: row.maximum_play_seconds,
    mode: row.mode,
    prizeName: str('prize_name'),
    prizeProduct: {
      condition: str('prize_product_condition'),
      id: str('prize_product_id'),
      imageUrl: str('prize_product_image_url'),
      name: str('prize_product_name'),
      variantId: str('prize_variant_id'),
    },
    questionCount: row.question_count,
    resultsPublishedAt: row.results_published_at,
    rulesVersion: row.rules_version,
    startsAt: row.starts_at,
    status: effectiveStatus,
    timePerQuestionSeconds: row.time_per_question_seconds,
    timeZone: row.time_zone,
    title: row.title,
  });
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}
