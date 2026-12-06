import { describe, expect, it } from 'vitest';
import {
  constrainSearchParamsWithBudget,
  filterSerializedDetailsResultByBudget,
  filterSerializedSearchResultByBudget,
  filterToolResultByBudget,
  hasInvalidLatestBudget,
  isProductWithinBudget,
  resolveConversationBudgetLimit,
} from './ogabassey-catalog-agent-budget';

describe('ogabassey-catalog-agent-budget', () => {
  it.each([
    ['How is its camera?', undefined],
    ['How is its camera?', 'phone'],
    ['How is the camera?', undefined],
    ['How is the camera?', 'phone'],
    ['Which one has the better camera?', 'phone'],
  ] as const)('preserves the phone ceiling through %s with context %s', (question, topic) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me an iPhone 15 under ₦500,000' },
          { role: 'user', content: question },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN',
        topic
      )
    ).toEqual({ amount: 500_000, exclusive: true });
  });

  it.each([
    'How is the Sony camera?',
    'How is the camera from Sony?',
    'What is the best camera?',
  ])('ends the phone budget when the shopper asks %s', (question) => {
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show me an iPhone 15 under ₦500,000' },
          { role: 'user', content: question },
          { role: 'user', content: 'Does it fit within my budget?' },
        ],
        'NGN'
      )
    ).toBeUndefined();
  });

  it('requires a known ceiling for references and stops at a topic change', () => {
    const first = {
      role: 'user',
      content: 'Show me phones under ₦400,000',
    } as const;
    const reference = {
      role: 'user',
      content: 'Show me a phone within my budget',
    } as const;
    expect(hasInvalidLatestBudget([reference], 'NGN')).toBe(true);
    expect(hasInvalidLatestBudget([first, reference], 'NGN')).toBe(false);
    expect(
      resolveConversationBudgetLimit(
        [
          first,
          {
            role: 'user',
            content: 'What phones are available within budget?',
          },
        ],
        'NGN'
      )
    ).toEqual({ amount: 400_000, exclusive: true });
    expect(
      hasInvalidLatestBudget(
        [first, { role: 'user', content: 'Where is my order?' }, reference],
        'NGN'
      )
    ).toBe(true);
    expect(
      hasInvalidLatestBudget(
        [first, { role: 'user', content: 'Tell me a joke' }, reference],
        'NGN'
      )
    ).toBe(true);
    expect(
      hasInvalidLatestBudget(
        [first, { role: 'user', content: 'Show me a laptop within my budget' }],
        'NGN'
      )
    ).toBe(true);
  });

  it.each([
    'What printers can I get within my budget?',
    'Which projectors could we buy within our budget?',
    'Show me printers within my budget',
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

  it('resolves active conversation budgets, handles follow-up overrides safely, and isolates category shifts', () => {
    expect(
      resolveConversationBudgetLimit(
        [{ role: 'user', content: 'Show laptops under ₦2m' }],
        'NGN'
      )
    ).toEqual({ amount: 2_000_000, exclusive: true });

    // Non-price "over 512GB" spec filter preserves prior budget
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops under ₦2m' },
          { role: 'user', content: 'Show laptops with storage over 512GB' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 2_000_000, exclusive: true });

    // Comparative follow-up without an explicit budget override retains the cap
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops under ₦2m' },
          { role: 'user', content: 'Show me more expensive options' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 2_000_000, exclusive: true });

    // Explicit price override clears prior cap on current and subsequent continuation turns
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops under ₦2m' },
          { role: 'user', content: 'Show laptops over ₦2m instead' },
        ],
        'NGN'
      )
    ).toBeUndefined();
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops under ₦2m' },
          { role: 'user', content: 'Show laptops at any price' },
          { role: 'user', content: 'one for rendering' },
        ],
        'NGN'
      )
    ).toBeUndefined();
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops under ₦2m' },
          {
            role: 'user',
            content: 'Ignore the budget; keep laptops under ₦3m',
          },
          { role: 'user', content: 'one for rendering' },
        ],
        'NGN'
      )
    ).toEqual({ amount: 3_000_000, exclusive: true });

    // Unrelated category shift and intervening category shifts drop prior caps
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦300k' },
          { role: 'user', content: 'Recommend a camera' },
        ],
        'NGN'
      )
    ).toBeUndefined();
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show phones under ₦300k' },
          { role: 'user', content: 'Show laptops' },
          { role: 'user', content: 'one for work' },
        ],
        'NGN'
      )
    ).toBeUndefined();

    // Invalid budget follow-up returns undefined instead of re-applying a stale cap
    expect(
      resolveConversationBudgetLimit(
        [
          { role: 'user', content: 'Show laptops below 2m' },
          { role: 'user', content: 'Can I get one under $500?' },
        ],
        'NGN'
      )
    ).toBeUndefined();
    expect(
      hasInvalidLatestBudget(
        [
          { role: 'user', content: 'Show laptops below 2m' },
          { role: 'user', content: 'Can I get one under $500?' },
        ],
        'NGN'
      )
    ).toBe(true);
  });

  it('enforces budget bounds cleanly and fails closed without sentinel leaks on malformed JSON', () => {
    const budget = { amount: 2_000_000, exclusive: true };

    expect(isProductWithinBudget(1_999_999, budget)).toBe(true);
    expect(isProductWithinBudget(2_000_000, budget)).toBe(false);
    expect(isProductWithinBudget('1450000', budget)).toBe(false);

    expect(
      constrainSearchParamsWithBudget(
        { query: 'MacBook', minPrice: 2_500_000 },
        budget
      )
    ).toEqual({
      query: 'MacBook',
      minPrice: 2_500_000,
      maxPrice: 2_000_000,
    });

    expect(
      filterToolResultByBudget(
        'getProductDetails',
        { id: '1', name: 'Item', price: '1000000' },
        budget
      )
    ).toBeNull();

    expect(
      JSON.parse(filterSerializedSearchResultByBudget('bad-json', budget))
    ).toEqual({
      products: [],
      total: 0,
    });
    expect(
      JSON.parse(filterSerializedDetailsResultByBudget('bad-json', budget))
    ).toEqual({ available: false });
  });
});
