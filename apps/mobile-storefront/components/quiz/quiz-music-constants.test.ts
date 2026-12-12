import { expect, it } from '@jest/globals';
import {
  PLAYBACK_RECOVERY_INTERVAL_MS,
  QUIZ_MUSIC_VOLUME,
} from './quiz-music-constants';

it('keeps the soundtrack quiet and leaves three seconds between recovery attempts', () => {
  expect(QUIZ_MUSIC_VOLUME).toBe(0.16);
  expect(PLAYBACK_RECOVERY_INTERVAL_MS).toBe(3_000);
});
