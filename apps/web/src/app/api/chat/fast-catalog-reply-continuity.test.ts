import { expect, it, vi } from 'vitest';
import {
  buildFastCatalogReply,
  categories,
  product,
} from './fast-catalog-reply.test-support';

it('binds the verified search ceiling and comparator to visible cards', async () => {
  const { discoveryChoices } = await import(
    '@/lib/ekaette-shopping/discovery-choices'
  );
  const reply = await buildFastCatalogReply(
    ['Show me phones under ₦400,000'],
    categories,
    async () => [{ ...product, id: '22222222-2222-4222-8222-222222222222' }],
    'NGN'
  );
  if (!reply) throw Error('missing cards');
  expect(discoveryChoices(reply)?.budget).toEqual({
    amount: 400000,
    currency: 'NGN',
    exclusive: true,
  });
});

it.each([
  ['Show me phones', 300000, true],
  ['Show me phones under ₦200000', 200000, true],
] as const)('uses one effective ceiling for retrieval and memory on %s', async (question, amount, exclusive) => {
  const load = vi.fn(async () => []);
  const result = await buildFastCatalogReply(
    [question],
    categories,
    load,
    'NGN',
    { currency: 'NGN', amount: 300000, exclusive: true }
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: amount, exclusiveMaxPrice: exclusive })
  );
  expect(result?.searchBudget).toEqual({ amount, currency: 'NGN', exclusive });
});

it('withdraws a prior ceiling before fetching the next cards', async () => {
  const load = vi.fn(async (_intent: unknown) => []);
  const result = await buildFastCatalogReply(
    ['Show me phones under ₦200000', 'Show me phones'],
    categories,
    load,
    'NGN',
    null
  );
  expect(load).toHaveBeenCalledOnce();
  expect(load.mock.calls[0][0]).not.toHaveProperty('maxPrice');
  expect(result?.searchBudget).toBeUndefined();
});

it('records a resolved category even if the connector returns no matches', async () => {
  const result = await buildFastCatalogReply(
    ['Show me phones'],
    categories,
    async () => []
  );
  expect(result).toMatchObject({
    catalogChecked: true,
    searchScope: 'category',
    events: [],
  });
});
it('resolves a reference to a saved limit without needing the previous transcript', async () => {
  const load = vi.fn(async () => [product]);
  const budget = { amount: 300000, currency: 'NGN', exclusive: true };
  const result = await buildFastCatalogReply(
    ['Show me phones within my budget'],
    categories,
    load,
    'NGN',
    budget
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: 300000, exclusiveMaxPrice: true })
  );
  expect(result?.searchBudget).toEqual(budget);
});
it('honours a stricter reference against a saved inclusive cap', async () => {
  const load = vi.fn(async () => [product]);
  const result = await buildFastCatalogReply(
    ['Show me phones under my budget'],
    categories,
    load,
    'NGN',
    { amount: 300000, currency: 'NGN', exclusive: false }
  );
  expect(result?.searchBudget).toMatchObject({
    amount: 300000,
    exclusive: true,
  });
});

it.each([
  ['gaming', 300000, true],
  ['gaming under ₦450000', 450000, true],
  ['camera at most ₦200000', 200000, false],
] as const)('uses a saved ceiling ahead of older prose but behind a new amount for %s', async (latest, amount, exclusive) => {
  const load = vi.fn(async () => []);
  const result = await buildFastCatalogReply(
    ['Show me phones under ₦600000', latest],
    categories,
    load,
    'NGN',
    { amount: 300000, exclusive: true, currency: 'NGN' }
  );
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ maxPrice: amount, exclusiveMaxPrice: exclusive })
  );
  expect(result?.searchBudget).toEqual({ amount, currency: 'NGN', exclusive });
});
