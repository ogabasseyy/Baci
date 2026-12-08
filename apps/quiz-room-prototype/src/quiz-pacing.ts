export type QuizParticipantTier = 'instant' | 'fast' | 'scaled' | 'mega';

export interface QuizPacingProfile {
  tier: QuizParticipantTier;
  scoreboardTickMs: number;
  edgeCacheMaxAgeSeconds: number;
  livePollAfterMs: number;
  closeJitterMs: number;
  postClosePollAfterMs: number;
}

export const QUIZ_PACING_HEADERS = {
  pollAfterMs: 'X-Baci-Quiz-Poll-After-Ms',
  closeJitterMs: 'X-Baci-Quiz-Close-Jitter-Ms',
  tier: 'X-Baci-Quiz-Participant-Tier',
} as const;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Capacity-backed Edge Worker pacing profile (mirrors `@baci/shared/lib/quiz-pacing`).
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

/**
 * Scales a room's default scoreboard batch tick by active room occupancy when
 * `config.scoreboardTickMs` is not explicitly configured.
 */
export function resolveRoomScoreboardTickMs(
  roomAttemptCount: number,
  configuredTickMs?: number
): number {
  if (
    typeof configuredTickMs === 'number' &&
    Number.isFinite(configuredTickMs) &&
    configuredTickMs > 0
  ) {
    return configuredTickMs;
  }
  if (roomAttemptCount < 250) return 350;
  if (roomAttemptCount <= 1_000) return 600;
  return 2_000;
}
