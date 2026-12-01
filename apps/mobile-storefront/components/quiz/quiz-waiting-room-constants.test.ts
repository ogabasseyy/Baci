import { describe, expect, it } from '@jest/globals';
import {
  WAITING_ROOM_KICKOFF_SPREAD_MS,
  WAITING_ROOM_LATE_JOIN_SPREAD_MS,
} from './quiz-waiting-room-constants';

describe('quiz-waiting-room-constants', () => {
  it('keeps late-join jitter strictly positive and bounded below the kickoff spread', () => {
    expect(WAITING_ROOM_KICKOFF_SPREAD_MS).toBe(3_000);
    expect(WAITING_ROOM_LATE_JOIN_SPREAD_MS).toBe(500);
    expect(WAITING_ROOM_LATE_JOIN_SPREAD_MS).toBeGreaterThan(0);
    expect(WAITING_ROOM_LATE_JOIN_SPREAD_MS).toBeLessThan(
      WAITING_ROOM_KICKOFF_SPREAD_MS
    );
  });
});
