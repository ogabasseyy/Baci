import { expect, it, vi } from 'vitest';
import { fulfilShoppingPlan } from './fulfil-shopping-plan';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
const store = { read: vi.fn(), write: vi.fn().mockResolvedValue('checkpoint') };

it('does not fulfil a transfer as a shopping plan or save a shopping choice', async () => {
  const retainChoice = vi.fn();
  const result = await fulfilShoppingPlan({
    tenant,
    store,
    deadlineMs: 1000,
    signal: new AbortController().signal,
    last: { role: 'user', content: 'Support' },
    messages: [],
    admitted: false,
    retainChoice,
    search: undefined,
    plan: { intent: 'handoff', priority: null, budget: null, targets: [] },
  });
  expect(result).toBeNull();
  expect(retainChoice).not.toHaveBeenCalled();
  expect(store.write).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('the saved discovery and the catalogue use the same reduced ceiling after a category switch (prior coaching %s)', async (coached) => {
  const catalog = await import('@/app/api/chat/fast-catalog-flow');
  const search = vi
    .spyOn(catalog, 'tryFastCatalogChat')
    .mockResolvedValue({ text: 'Laptops', events: [] });
  const last = { role: 'user' as const, content: 'Show me laptops' };
  const id = crypto.randomUUID();
  try {
    const next = await fulfilShoppingPlan({
      tenant,
      store,
      deadlineMs: Date.now() + 5000,
      signal: new AbortController().signal,
      last,
      messages: [last],
      admitted: true,
      retainChoice: vi.fn(),
      search: undefined,
      prior: {
        version: 1,
        targets: [],
        displayed: [{ model: 'iphone 13', productId: id }],
        budget: { amount: 450000, currency: 'NGN', exclusive: true },
        ...(coached
          ? { coaching: { category: 'phones' as const, priority: null } }
          : {}),
      },
      plan: {
        intent: 'discover',
        priority: null,
        budget: null,
        targets: [],
        continuesDecision: true,
      },
    });
    expect(next?.state?.budget).toBeNull();
    expect(next?.state?.coaching?.category).toBe('laptops');
    expect(next?.state?.displayed).toBeUndefined();
    expect(store.write).toHaveBeenCalledWith(next?.state);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ continuingBudget: null })
    );
  } finally {
    search.mockRestore();
  }
});

it('scopes a fresh empty discovery to its category before a planner continuation', async () => {
  const catalog = await import('@/app/api/chat/fast-catalog-flow');
  const limit = { amount: 300000, exclusive: true, currency: 'NGN' };
  const search = vi
    .spyOn(catalog, 'tryFastCatalogChat')
    .mockResolvedValueOnce({
      text: 'No matches',
      events: [],
      searchBudget: limit,
    })
    .mockResolvedValueOnce({ text: 'Phones', events: [] });
  const inputs = {
    tenant,
    store,
    deadlineMs: Date.now() + 5000,
    signal: new AbortController().signal,
    admitted: true,
    retainChoice: vi.fn(),
    search: undefined,
  };
  const first = {
    role: 'user' as const,
    content: 'Show me laptops under ₦300,000',
  };
  const next = { role: 'user' as const, content: 'Show me phones' };
  const plan = {
    intent: 'discover' as const,
    targets: [],
    budget: null,
    priority: null,
  };
  try {
    const saved = await fulfilShoppingPlan({
      ...inputs,
      last: first,
      messages: [first],
      plan: { ...plan, budget: limit, continuesDecision: false },
    });
    expect(saved?.state?.coaching?.category).toBe('laptops');
    expect(saved?.state?.budget).toEqual(limit);
    const result = await fulfilShoppingPlan({
      ...inputs,
      last: next,
      messages: [first, next],
      prior: saved?.state,
      plan: { ...plan, continuesDecision: true },
    });
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ continuingBudget: null })
    );
    expect(result?.state?.budget).toBeNull();
    expect(result?.state?.coaching?.category).toBe('phones');
  } finally {
    search.mockRestore();
  }
});
