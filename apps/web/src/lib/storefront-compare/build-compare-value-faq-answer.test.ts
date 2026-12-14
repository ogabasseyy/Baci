import { describe, expect, it } from 'vitest';
import { buildCompareValueFaqAnswer } from './build-compare-value-faq-answer';

describe('buildCompareValueFaqAnswer', () => {
  it('avoids volatile stock claims in comparison value FAQ answers', () => {
    const answer = buildCompareValueFaqAnswer({
      leftName: 'iPhone 15 Pro',
      rightName: 'iPhone 15',
      differenceLabels: 'camera hardware and refresh rate',
    });

    expect(answer).toContain('camera hardware');
    expect(answer).not.toMatch(/confirm live stock/i);
  });
});
