export type QuizParticipantTier = 'instant' | 'fast' | 'scaled' | 'mega';

export interface QuizPacingProfile {
  tier: QuizParticipantTier;
  scoreboardTickMs: number;
  edgeCacheMaxAgeSeconds: number;
  livePollAfterMs: number;
  closeJitterMs: number;
  postClosePollAfterMs: number;
}

export interface QuizPacingHints {
  pollAfterMs: number | null;
  closeJitterMs: number | null;
  tier: QuizParticipantTier | null;
}

export const QUIZ_PACING_HEADERS = {
  pollAfterMs: 'X-Baci-Quiz-Poll-After-Ms',
  closeJitterMs: 'X-Baci-Quiz-Close-Jitter-Ms',
  tier: 'X-Baci-Quiz-Participant-Tier',
} as const;

const MIN_CLIENT_POLL_MS = 1_000;
const MAX_CLIENT_POLL_MS = 30_000;
const MIN_CLOSE_JITTER_MS = 0;
const MAX_CLOSE_JITTER_MS = 15_000;
const OVERLOAD_FLOOR_MS = 15_000;
const RELAX_REQUIRED_HEALTHY_STREAK = 3;

const VALID_TIERS = new Set<QuizParticipantTier>([
  'instant',
  'fast',
  'scaled',
  'mega',
]);

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Computes capacity-backed server & client quiz pacing from live participant count.
 * Grounded in 16 DO replica/result lanes (~4,800 uncached RPS at <=300 RPS/DO):
 * - instant (<= 1,000): sub-second room ticks, 2.5–3s live polls, 250–500ms close jitter
 * - fast (1,001 – 15,000): 1s room ticks, 5s live polls, 0.5–3s close jitter
 * - scaled (15,001 – 150,000): 2s room ticks, 8s live polls, 3–6s close jitter
 * - mega (> 150,000): 3s room ticks, 12s live polls, 6–10s close jitter
 * Unknown (`null`/`undefined`) count defaults conservatively to `scaled`.
 */
export function resolveQuizPacingProfile(
  participantCount: number | null | undefined
): QuizPacingProfile {
  if (
    typeof participantCount !== 'number' ||
    !Number.isFinite(participantCount) ||
    participantCount < 0
  ) {
    return {
      tier: 'scaled',
      scoreboardTickMs: 2_000,
      edgeCacheMaxAgeSeconds: 3,
      livePollAfterMs: 8_000,
      closeJitterMs: 4_000,
      postClosePollAfterMs: 6_000,
    };
  }

  const n = Math.floor(participantCount);
  const closeJitterMs = clampInt(n * 0.5, 250, 10_000);

  if (n <= 1_000) {
    return {
      tier: 'instant',
      scoreboardTickMs: n < 250 ? 250 : 400,
      edgeCacheMaxAgeSeconds: n < 250 ? 0 : 1,
      livePollAfterMs: n < 250 ? 2_500 : 3_000,
      closeJitterMs,
      postClosePollAfterMs: 1_500,
    };
  }

  if (n <= 15_000) {
    return {
      tier: 'fast',
      scoreboardTickMs: 1_000,
      edgeCacheMaxAgeSeconds: 2,
      livePollAfterMs: n <= 5_000 ? 4_000 : 5_500,
      closeJitterMs: clampInt(n * 0.2, 500, 3_000),
      postClosePollAfterMs: 3_000,
    };
  }

  if (n <= 150_000) {
    return {
      tier: 'scaled',
      scoreboardTickMs: 2_000,
      edgeCacheMaxAgeSeconds: 3,
      livePollAfterMs: 8_000,
      closeJitterMs: clampInt(
        3_000 + ((n - 15_000) / 135_000) * 3_000,
        3_000,
        6_000
      ),
      postClosePollAfterMs: 6_000,
    };
  }

  return {
    tier: 'mega',
    scoreboardTickMs: 3_000,
    edgeCacheMaxAgeSeconds: 5,
    livePollAfterMs: 12_000,
    closeJitterMs: clampInt(
      6_000 + ((n - 150_000) / 850_000) * 4_000,
      6_000,
      10_000
    ),
    postClosePollAfterMs: 10_000,
  };
}

export function buildQuizPacingHeaders(
  profile: QuizPacingProfile,
  phase: 'live' | 'post_close' = 'live'
): Record<string, string> {
  const pollMs =
    phase === 'live' ? profile.livePollAfterMs : profile.postClosePollAfterMs;
  return {
    [QUIZ_PACING_HEADERS.pollAfterMs]: String(pollMs),
    [QUIZ_PACING_HEADERS.closeJitterMs]: String(profile.closeJitterMs),
    [QUIZ_PACING_HEADERS.tier]: profile.tier,
  };
}

interface HeaderReader {
  get(name: string): string | null;
}

export function parseQuizPacingHeaders(
  headers: HeaderReader | null | undefined
): QuizPacingHints {
  if (!headers) {
    return { pollAfterMs: null, closeJitterMs: null, tier: null };
  }
  const rawPoll = headers.get(QUIZ_PACING_HEADERS.pollAfterMs);
  const rawJitter = headers.get(QUIZ_PACING_HEADERS.closeJitterMs);
  const rawTier = headers.get(QUIZ_PACING_HEADERS.tier);

  const parsedPoll = rawPoll !== null ? Number(rawPoll) : Number.NaN;
  const parsedJitter = rawJitter !== null ? Number(rawJitter) : Number.NaN;

  return {
    pollAfterMs: Number.isFinite(parsedPoll)
      ? clampInt(parsedPoll, MIN_CLIENT_POLL_MS, MAX_CLIENT_POLL_MS)
      : null,
    closeJitterMs: Number.isFinite(parsedJitter)
      ? clampInt(parsedJitter, MIN_CLOSE_JITTER_MS, MAX_CLOSE_JITTER_MS)
      : null,
    tier:
      rawTier && VALID_TIERS.has(rawTier as QuizParticipantTier)
        ? (rawTier as QuizParticipantTier)
        : null,
  };
}

/**
 * Monotonic spike ratchet: jumps upward immediately when player load increases
 * or overload occurs, and only relaxes after 3 consecutive lower hints.
 */
export function createQuizPacingRatchet(initialPollMs: number) {
  let currentPollMs = clampInt(
    initialPollMs,
    MIN_CLIENT_POLL_MS,
    MAX_CLIENT_POLL_MS
  );
  let lowerStreak = 0;

  return {
    current(): number {
      return currentPollMs;
    },
    observeHint(hintPollMs: number | null | undefined): number {
      if (typeof hintPollMs !== 'number' || !Number.isFinite(hintPollMs)) {
        return currentPollMs;
      }
      const bounded = clampInt(
        hintPollMs,
        MIN_CLIENT_POLL_MS,
        MAX_CLIENT_POLL_MS
      );
      if (bounded >= currentPollMs) {
        currentPollMs = bounded;
        lowerStreak = 0;
        return currentPollMs;
      }
      lowerStreak += 1;
      if (lowerStreak >= RELAX_REQUIRED_HEALTHY_STREAK) {
        currentPollMs = bounded;
        lowerStreak = 0;
      }
      return currentPollMs;
    },
    observeOverload(): number {
      currentPollMs = Math.max(currentPollMs, OVERLOAD_FLOOR_MS);
      lowerStreak = 0;
      return currentPollMs;
    },
  };
}
