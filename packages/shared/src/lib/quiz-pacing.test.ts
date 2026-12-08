import { describe, expect, it } from 'vitest';
import {
  buildQuizPacingHeaders,
  createQuizPacingRatchet,
  parseQuizPacingHeaders,
  QUIZ_PACING_HEADERS,
  resolveQuizPacingProfile,
} from './quiz-pacing';

describe('quiz-pacing', () => {
  it('assigns instant tier up to 1,000 players and scales up smoothly', () => {
    const three = resolveQuizPacingProfile(3);
    expect(three.tier).toBe('instant');
    expect(three.edgeCacheMaxAgeSeconds).toBe(0);
    expect(three.livePollAfterMs).toBe(2_500);
    expect(three.closeJitterMs).toBe(250);
    expect(three.postClosePollAfterMs).toBe(1_500);

    const thousand = resolveQuizPacingProfile(1_000);
    expect(thousand.tier).toBe('instant');
    expect(thousand.closeJitterMs).toBe(500);

    const tenK = resolveQuizPacingProfile(10_000);
    expect(tenK.tier).toBe('fast');
    expect(tenK.livePollAfterMs).toBe(5_500);
    expect(tenK.closeJitterMs).toBe(5_000);

    const hundredK = resolveQuizPacingProfile(100_000);
    expect(hundredK.tier).toBe('scaled');
    expect(hundredK.livePollAfterMs).toBe(8_000);
    expect(hundredK.closeJitterMs).toBe(10_000);

    const million = resolveQuizPacingProfile(1_000_000);
    expect(million.tier).toBe('mega');
    expect(million.livePollAfterMs).toBe(12_000);
    expect(million.closeJitterMs).toBe(10_000);
  });

  it('defaults conservatively to scaled tier when count is null or invalid', () => {
    expect(resolveQuizPacingProfile(null).tier).toBe('scaled');
    expect(resolveQuizPacingProfile(-5).tier).toBe('scaled');
  });

  it('round-trips HTTP pacing headers and clamps out-of-range values', () => {
    const headers = new Headers(
      buildQuizPacingHeaders(resolveQuizPacingProfile(42), 'post_close')
    );
    expect(parseQuizPacingHeaders(headers)).toEqual({
      pollAfterMs: 1_500,
      closeJitterMs: 250,
      tier: 'instant',
    });

    const wild = new Headers({
      [QUIZ_PACING_HEADERS.pollAfterMs]: '50',
      [QUIZ_PACING_HEADERS.closeJitterMs]: '999999',
      [QUIZ_PACING_HEADERS.tier]: 'unknown',
    });
    expect(parseQuizPacingHeaders(wild)).toEqual({
      pollAfterMs: 1_000,
      closeJitterMs: 15_000,
      tier: null,
    });
  });

  it('ratchets upward immediately on audience spikes and relaxes only after 3 healthy ticks', () => {
    const ratchet = createQuizPacingRatchet(2_500);
    expect(ratchet.observeHint(8_000)).toBe(8_000);
    // Single lower hint does not immediately drop protection
    expect(ratchet.observeHint(2_500)).toBe(8_000);
    expect(ratchet.observeHint(2_500)).toBe(8_000);
    expect(ratchet.observeHint(2_500)).toBe(2_500);

    expect(ratchet.observeOverload()).toBe(15_000);
    expect(ratchet.observeHint(3_000)).toBe(15_000);
  });
});
