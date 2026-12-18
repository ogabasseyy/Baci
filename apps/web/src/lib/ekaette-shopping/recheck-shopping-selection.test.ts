import './run-phone-shopping-history.test-support';
import { expect, it, vi } from 'vitest';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { mock, user, options } = phoneShoppingFixture;
it.each([
  0, 1,
])('does not serve a cancelled lookup for index %i', async (selectionIndex) => {
  const result = await recheckShoppingSelection({
    ...options(),
    signal: AbortSignal.abort(),
    messages: [user('How much?')],
    plan: {
      intent: 'recheck',
      readAnchor: 'saved',
      targets: [],
      selectionIndex,
      budget: null,
      priority: 'price',
    },
    prior: {
      version: 1,
      targets: [
        { model: 'iphone 15', storage: [], conditions: [], colors: [] },
      ],
      budget: null,
    },
  });
  expect(result).toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('retains both offers in their original order while rechecking a single configuration', async () => {
  const prior = {
    version: 1 as const,
    targets: [128, 256].map((storage) => ({
      model: 'iphone 15',
      storage: [storage],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const result = await recheckShoppingSelection({
    ...options(),
    messages: [user('How about the second?')],
    plan: {
      intent: 'recheck',
      readAnchor: 'saved',
      selectionIndex: 1,
      targets: [],
      budget: null,
      priority: 'stock',
    },
    prior,
  });
  expect(result?.state).toMatchObject({ ...prior, focusedIndex: 1 });
  expect(mock.snapshot).toHaveBeenCalledOnce();
});

it('rechecks the suggested capacity instead of quoting the base phone', async () => {
  const prior = {
    version: 1 as const,
    targets: [{ model: 'iphone 15', storage: [], conditions: [], colors: [] }],
    budget: null,
    focusedIndex: 1,
    suggestion: { index: 0, gb: 256 },
  };
  const result = await recheckShoppingSelection({
    ...options(),
    messages: [user('How much for the one you picked?')],
    plan: {
      intent: 'recheck',
      readAnchor: 'recommendation',
      selectionIndex: 0,
      targets: [],
      budget: null,
      priority: 'price',
    },
    prior,
  });
  expect(result?.reply.text).toContain('256 GB');
  expect(result?.state?.focusedIndex).toBe(0);
  expect(result?.state?.targets[0].storage).toEqual([]);
});

async function recheckSuggestion(productId: string) {
  return recheckShoppingSelection({
    ...options(),
    messages: [user('How much for the one you picked?')],
    plan: {
      intent: 'recheck',
      readAnchor: 'recommendation',
      selectionIndex: 1,
      targets: [],
      budget: null,
      priority: 'price',
    },
    prior: {
      version: 1,
      targets: ['iphone 12', 'iphone 15'].map((model) => ({
        model,
        storage: [],
        conditions: [],
        colors: [],
      })),
      productIds: ['33333333-3333-4333-8333-333333333333', productId],
      budget: null,
      suggestion: { index: 1, gb: 256, condition: 'used' },
    },
  });
}
it('rechecks the exact listing when a suggestion narrows the original capacity and condition', async () => {
  const catalog = await import('@/ai/chat-catalog-handlers');
  const lookup = vi.spyOn(catalog, 'handleGetProductDetails');
  try {
    const result = await recheckSuggestion(phoneShoppingFixture.item.id);
    expect(lookup).toHaveBeenCalledWith(
      { productId: phoneShoppingFixture.item.id },
      options().tenant,
      expect.any(AbortSignal)
    );
    expect(result?.reply.text).toContain('256 GB');
    expect(result?.state?.focusedIndex).toBe(1);
  } finally {
    lookup.mockRestore();
  }
});
it('never represents a different listing of the same model as the original suggestion', async () => {
  const result = await recheckSuggestion(
    '44444444-4444-4444-8444-444444444444'
  );
  expect(result?.reply.text).toContain('original listing');
  expect(result?.reply.events).toEqual([]);
  expect(result?.state?.productIds?.[1]).toBe(
    '44444444-4444-4444-8444-444444444444'
  );
});
it.each([
  'saved',
  'focus',
] as const)('keeps a compatible suggestion after a %s read for a single phone', async (readAnchor) => {
  const prior = {
    version: 1 as const,
    targets: [{ model: 'iphone 15', storage: [], conditions: [], colors: [] }],
    budget: null,
    focusedIndex: 0,
    productIds: ['22222222-2222-4222-8222-222222222222'],
    suggestion: { index: 0, gb: 256 },
  };
  const result = await recheckShoppingSelection({
    ...options(),
    messages: [user('How much does it start at?')],
    prior,
    plan: {
      intent: 'recheck',
      readAnchor,
      selectionIndex: 0,
      targets: [],
      budget: null,
      priority: 'price',
    },
  });
  expect(result?.state?.suggestion).toEqual(prior.suggestion);
  expect(result?.state?.targets).toEqual(prior.targets);
  expect(mock.snapshot).toHaveBeenCalledOnce();
});
