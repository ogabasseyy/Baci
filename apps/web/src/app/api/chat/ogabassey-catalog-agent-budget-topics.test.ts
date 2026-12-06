import { describe, expect, it } from 'vitest';
import {
  hasInvalidLatestBudget,
  resolveConversationBudgetLimit,
} from './ogabassey-catalog-agent-budget';

describe('catalog budget conversation topics', () => {
  it.each([
    'What printers can I get within my budget?',
    'Which projectors could we buy within our budget?',
    'Show me printers within my budget',
    'How about printers within my budget?',
  ])('does not apply the previous phone budget to %s', (question) => {
    expect(
      hasInvalidLatestBudget(
        [
          { role: 'user', content: 'Show phones under ₦400,000' },
          { role: 'user', content: question },
        ],
        'NGN'
      )
    ).toBe(true);
  });

  it.each([
    'What can I get within my budget?',
    'Which ones can I get within my budget?',
    'Which other models can I get within my budget?',
    'What else can I get within my budget?',
    'Show me options within my budget',
    'What about 256 GB within my budget?',
    'How about a cheaper one within my budget?',
    'Show me more phones, same budget',
  ])('retains the phone budget for a referential follow-up: %s', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦400,000' },
          { role: 'user', content: question },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
  });

  it.each([
    'printers',
    'projectors',
  ])('stops at a fresh request for %s outside the detected groups', (productType) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me phones under ₦400,000' },
          { role: 'user', content: `Show me ${productType}` },
          {
            role: 'user',
            content: `What ${productType} can I get within my budget?`,
          },
        ],
        'NGN'
      )
    ).toBeUndefined();
  });

  it.each([
    'Do you have printers?',
    'Do you carry printers?',
    'Do you stock printers?',
    'Can I get printers?',
  ])('treats %s as a fresh category request', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me phones under ₦400,000' },
          { role: 'user', content: question },
          {
            role: 'user',
            content: 'What printers can I get within my budget?',
          },
        ],
        'NGN'
      )
    ).toBeUndefined();
  });

  it('retains the same budget when the stock request refers to the selected phone', () => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me phones under ₦400,000' },
          { role: 'user', content: 'Do you have it?' },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
  });
});
