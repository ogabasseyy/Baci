import type { QuizV2Event } from '@baci/shared/schemas';

export const QUIZ_CLIENT_FEATURES_HEADER = 'X-Baci-Quiz-Features';

export interface QuizClientFeatureFlags {
  sponsorV2: boolean;
  timerMode: boolean;
}

export function parseQuizClientFeatures(
  headerValue: string | null
): QuizClientFeatureFlags {
  if (!headerValue) {
    return { sponsorV2: false, timerMode: false };
  }
  const tokens = new Set(
    headerValue
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean)
  );
  return {
    sponsorV2: tokens.has('sponsor-v2'),
    timerMode: tokens.has('timer-mode'),
  };
}

/**
 * Event keys added to the shared strict v2 contract in PR #4765. App builds and
 * OTA bundles compiled before that change parse events with a strict schema
 * that rejects these keys, failing the entire events list ("Invalid quiz
 * response"). Strip them unless the client advertises support via
 * `X-Baci-Quiz-Features`, and omit default/empty values even for capable
 * clients.
 */
export function omitDefaultQuizEventFields<T extends QuizV2Event>(
  event: T,
  features: QuizClientFeatureFlags = { sponsorV2: false, timerMode: false }
): T {
  const {
    audioTitle,
    audioUrl,
    sponsorProductSlug,
    sponsorTagline,
    studyNotes,
    timerMode,
    ...rest
  } = event;
  return {
    ...rest,
    ...(features.sponsorV2 && audioTitle != null ? { audioTitle } : {}),
    ...(features.sponsorV2 && audioUrl != null ? { audioUrl } : {}),
    ...(features.sponsorV2 && sponsorProductSlug != null
      ? { sponsorProductSlug }
      : {}),
    ...(features.sponsorV2 && sponsorTagline != null ? { sponsorTagline } : {}),
    ...(features.sponsorV2 && studyNotes && studyNotes.length > 0
      ? { studyNotes }
      : {}),
    ...(features.timerMode &&
    timerMode !== undefined &&
    timerMode !== 'per_question'
      ? { timerMode }
      : {}),
  } as T;
}
