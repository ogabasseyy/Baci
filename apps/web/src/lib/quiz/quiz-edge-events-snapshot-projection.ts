import { quizV2EventSchema } from '@baci/shared/schemas';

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
  edge_admission_enabled?: boolean | null;
  compliance_verified?: boolean | null;
  regulatory_basis?: string | null;
  regulatory_jurisdiction?: string | null;
  regulatory_evidence_ref?: string | null;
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
  const httpsUrl = (key: string): string | null => {
    const val = str(key);
    return val && /^https:\/\//i.test(val) ? val : null;
  };
  const studyNotesRaw = settings.study_notes;
  const studyNotes = Array.isArray(studyNotesRaw)
    ? studyNotesRaw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0 && item.length <= 200)
        .slice(0, 6)
    : undefined;
  const timerMode =
    settings.timer_mode === 'total_time_only'
      ? 'total_time_only'
      : 'per_question';
  const endsAtMs = row.ends_at ? Date.parse(row.ends_at) : Number.NaN;
  const effectiveStatus =
    Number.isFinite(endsAtMs) && endsAtMs <= nowMs && !row.results_published_at
      ? 'finalizing'
      : row.status;

  const parsed = quizV2EventSchema.safeParse({
    ...(str('audio_title') ? { audioTitle: str('audio_title') } : {}),
    ...(httpsUrl('audio_url') ? { audioUrl: httpsUrl('audio_url') } : {}),
    ...(row.backend_mode === 'edge_rooms' || row.backend_mode === 'postgres'
      ? { backendMode: row.backend_mode }
      : {}),
    ...(row.edge_admission_enabled ? { edgeAdmissionEnabled: true } : {}),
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
    ...(httpsUrl('sponsor_logo_url')
      ? { sponsorLogoUrl: httpsUrl('sponsor_logo_url') }
      : {}),
    ...(str('sponsor_name') ? { sponsorName: str('sponsor_name') } : {}),
    ...(str('sponsor_product_slug')
      ? { sponsorProductSlug: str('sponsor_product_slug') }
      : {}),
    ...(str('sponsor_tagline')
      ? { sponsorTagline: str('sponsor_tagline') }
      : {}),
    startsAt: row.starts_at,
    status: effectiveStatus,
    ...(studyNotes && studyNotes.length > 0 ? { studyNotes } : {}),
    timePerQuestionSeconds: row.time_per_question_seconds,
    timeZone: row.time_zone,
    timerMode,
    title: row.title,
  });
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}
