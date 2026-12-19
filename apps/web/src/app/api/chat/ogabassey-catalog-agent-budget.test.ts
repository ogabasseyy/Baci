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
    'How about camera quality?',
    'Camera quality?',
    'What about camera quality?',
  ])('keeps the selected phone budget after %s', (question) => {
    const messages = [
      'Show phones under ₦400,000',
      question,
      'How much is it?',
    ].map((content) => ({ role: 'user' as const, content }));
    expect(resolveConversationBudgetLimit(messages, 'NGN', 'phone')).toEqual({
      amount: 400_000,
      exclusive: true,
    });
  });

  it.each([
    ['How is its camera?', undefined],
    ['How is its camera?', 'phone'],
    ['How is the camera?', undefined],
    ['How is the camera?', 'phone'],
    ['Which one has the better camera?', 'phone'],
    ['How are its speakers?', undefined],
    ['How is its audio?', 'phone'],
    ['How are the speakers?', undefined],
    ['How is the audio?', 'phone'],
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
    'What are the best speakers?',
    'How are the speakers from Sony?',
    'Show me its speakers for sale',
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
      maxPrice: 2_000_000 * (1 - Number.EPSILON),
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
it('uses the same minimum purchase cost for serialized search and detail cards', () => {
  const limit = { amount: 76000, exclusive: true };
  const row = { price: 38000, minimum_order_quantity: 2 };
  expect(
    JSON.parse(
      filterSerializedSearchResultByBudget(
        JSON.stringify({ products: [row] }),
        limit
      )
    )
  ).toEqual({ products: [], total: 0 });
  expect(
    JSON.parse(
      filterSerializedDetailsResultByBudget(JSON.stringify(row), limit)
    )
  ).toEqual({ available: false });
});
