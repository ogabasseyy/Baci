import { describe, expect, it } from 'vitest';
import { buildPartialNoticeMessage } from './quiz-partial-notice';

const questions = new Array(6).fill(null) as never[];

describe('buildPartialNoticeMessage', () => {
  it('returns null for a complete result', () => {
    expect(buildPartialNoticeMessage({ questions })).toBeNull();
  });

  it('suggests adding facts when distinct facts ran out', () => {
    const message = buildPartialNoticeMessage({
      missingCount: 4,
      missingReason: 'insufficient_distinct_facts',
      questions,
    });
    expect(message).toContain('Generated 6 of 10 questions');
    expect(message).toContain('study-card notes or brand facts');
  });

  it('uses the generic message for other shortfalls', () => {
    const message = buildPartialNoticeMessage({
      missingCount: 2,
      missingReason: 'generation_incomplete',
      questions,
    });
    expect(message).toContain('Generated 6 of 8 questions');
    expect(message).not.toContain('study-card');
  });
});
