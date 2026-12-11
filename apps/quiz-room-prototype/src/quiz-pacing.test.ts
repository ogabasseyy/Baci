import { describe, expect, it } from 'vitest';
import {
  buildQuizPacingHeaders,
  QUIZ_PACING_HEADERS,
  resolveQuizPacingProfile,
  resolveRoomScoreboardTickMs,
} from './quiz-pacing';

describe('worker quiz-pacing', () => {
  it('scales room scoreboard tick by occupancy and respects explicit overrides', () => {
    expect(resolveRoomScoreboardTickMs(3)).toBe(350);
    expect(resolveRoomScoreboardTickMs(500)).toBe(600);
    expect(resolveRoomScoreboardTickMs(1_500)).toBe(2_000);
    expect(resolveRoomScoreboardTickMs(3, 5_000)).toBe(5_000);
  });

  it('builds consistent live and post_close pacing headers across audience tiers', () => {
    const small = resolveQuizPacingProfile(5);
    expect(buildQuizPacingHeaders(small, 'live')).toEqual({
      [QUIZ_PACING_HEADERS.pollAfterMs]: '2500',
      [QUIZ_PACING_HEADERS.closeJitterMs]: '250',
      [QUIZ_PACING_HEADERS.tier]: 'instant',
    });
    expect(buildQuizPacingHeaders(small, 'post_close')).toEqual({
      [QUIZ_PACING_HEADERS.pollAfterMs]: '1500',
      [QUIZ_PACING_HEADERS.closeJitterMs]: '250',
      [QUIZ_PACING_HEADERS.tier]: 'instant',
    });
  });
});
