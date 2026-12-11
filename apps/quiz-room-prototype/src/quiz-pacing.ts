export {
  buildQuizPacingHeaders,
  QUIZ_PACING_HEADERS,
  type QuizPacingProfile,
  type QuizParticipantTier,
  resolveQuizPacingProfile,
} from '@baci/shared/lib/quiz-pacing';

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
