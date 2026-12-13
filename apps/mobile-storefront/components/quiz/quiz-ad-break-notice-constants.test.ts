import { expect, it } from '@jest/globals';
import { QUIZ_AD_BREAK_NOTICE_MS } from './quiz-ad-break-notice-constants';

it('keeps the shared ad break notice visible for a second and a half', () => {
  expect(QUIZ_AD_BREAK_NOTICE_MS).toBe(1_500);
});
