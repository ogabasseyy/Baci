import { describe, expect, it } from 'vitest';
import {
  hasInvalidLatestBudget,
  resolveConversationBudgetLimit,
} from './ogabassey-catalog-agent-budget';

describe('catalog budget conversation topics', () => {
  it.each([
    'Samsung S24',
    'Poco F6',
  ])('keeps a phone budget for the recognized model %s', (model) => {
    const turns = [
      { role: 'user', content: 'Show me phones under ₦400,000' },
      { role: 'user', content: `Show me ${model} within my budget` },
    ] as const;
    expect(hasInvalidLatestBudget([...turns], 'NGN')).toBe(false);
    expect(resolveConversationBudgetLimit([...turns], 'NGN', 'phone')).toEqual({
      amount: 400_000,
      exclusive: true,
    });
  });

  it('keeps the strict limit on a later same-budget follow-up', () => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones with a budget of ₦400,000' },
          { role: 'user', content: 'Show phones under my budget' },
          { role: 'user', content: 'Show me more phones, same budget' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
  });

  it.each([
    '500 USD',
    '500 dollars',
    '500 Canadian dollars',
    '500€',
    '500USD',
  ])('does not use an old naira ceiling after a restatement in %s', (amount) => {
    const messages = [
      { role: 'user', content: 'Show phones under ₦400,000' },
      { role: 'user', content: `Show phones within my budget, ${amount}` },
    ] as const;
    expect(hasInvalidLatestBudget([...messages], 'NGN')).toBe(true);
    expect(
      resolveConversationBudgetLimit([...messages], 'NGN')
    ).toBeUndefined();
  });

  it.each([
    false,
    true,
  ])('uses the original ceiling when the shopper returns to within my budget (original strict %s)', (exclusive) => {
    expect(
      resolveConversationBudgetLimit(
        [
          {
            role: 'user',
            content: exclusive
              ? 'Show phones under ₦400,000'
              : 'Show phones with a budget of ₦400,000',
          },
          { role: 'user', content: 'Show phones below my budget' },
          { role: 'user', content: 'Show phones within my budget' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive });
  });

  it.each([
    'What printers can I get within my budget?',
    'Which projectors could we buy within our budget?',
    'Show me printers within my budget',
    'How about printers within my budget?',
    'Printers within my budget',
    'Office printers within my budget',
    'Can I see printers within my budget?',
    'Could I browse projectors within my budget?',
    'May I see printers within my budget?',
    'Are there any printers within my budget?',
    'Is there a projector within my budget?',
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
    'Can I see another one within my budget?',
    'What about 256 GB within my budget?',
    'How about a cheaper one within my budget?',
    'Blue within my budget',
    'Any others within my budget?',
    'Are there any of those within my budget?',
    'Are there any more within my budget?',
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
    'Have you got printers?',
    'Are printers in stock?',
    'Is a projector still available?',
    'Can I get printers?',
    'Can you show me printers?',
    'Could you find me printers?',
  ])('treats %s as a fresh category request', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me phones under ₦400,000' },
          { role: 'user', content: question },
          {
            role: 'user',
            content: 'Does it fit within my budget?',
          },
        ],
        'NGN'
      )
    ).toBeUndefined();
  });

  it.each([
    'Can you show me another one?',
    'Could you find me another option?',
    'Do you have the latter model?',
    'Have you got any of those?',
    'Have you got it?',
    'Is the second one in stock?',
    'Are they available?',
  ])('keeps the phone’s ceiling after %s', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦400,000' },
          { role: 'user', content: question },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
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

  it.each([
    'How about the battery?',
    'How about battery life?',
    'What about its battery life?',
    'How about the display?',
  ])('keeps the selected phone’s budget after asking about an attribute in %s', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦400,000' },
          { role: 'user', content: question },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
  });

  it.each([
    'How about a battery pack?',
    'What about the display stand?',
  ])('does not carry the phone budget into an alternative product in %s', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦400,000' },
          { role: 'user', content: question },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN'
      )
    ).toBeUndefined();
  });
});
