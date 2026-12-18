import { describe, expect, it } from 'vitest';
import {
  getSuperQuizOfficialRules,
  SUPERQUIZ_ELIGIBILITY_SUMMARY,
  SUPERQUIZ_FAQ,
  SUPERQUIZ_HOW_IT_WORKS_STEPS,
} from './quiz-guide';

describe('quiz-guide constants', () => {
  it('provides 4 sequential how-it-works steps without any purchase gate', () => {
    expect(SUPERQUIZ_HOW_IT_WORKS_STEPS).toHaveLength(4);
    expect(SUPERQUIZ_HOW_IT_WORKS_STEPS.map((s) => s.step)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(SUPERQUIZ_ELIGIBILITY_SUMMARY).toMatch(/free to enter/i);
    expect(SUPERQUIZ_ELIGIBILITY_SUMMARY).toMatch(/18\+/);
    expect(SUPERQUIZ_ELIGIBILITY_SUMMARY).toMatch(/no purchase/i);
  });

  it('explains how to redeem a prize as a separate order', () => {
    const claim = SUPERQUIZ_FAQ.find((item) => item.title.includes('claim'));
    expect(claim?.description).toMatch(/cart is empty/i);
    expect(claim?.description).toMatch(/before your claim expires/i);
  });

  it('formats the 6 official rules with exact seconds when provided', () => {
    const rules = getSuperQuizOfficialRules(15);
    expect(rules).toHaveLength(6);
    expect(rules[0]).toBe('You have 15 seconds for each question.');
    expect(rules[4]).toMatch(/entry is free/i);
    expect(rules[4]).toMatch(/18\+/);
    expect(rules[5]).toMatch(/no random draw/i);
  });

  it('uses general timer copy when no event duration is supplied', () => {
    const rules = getSuperQuizOfficialRules();
    expect(rules).toHaveLength(6);
    expect(rules[0]).toMatch(/countdown timer/i);
  });
});
