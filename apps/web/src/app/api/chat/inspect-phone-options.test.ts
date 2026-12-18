import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { inspectPhoneOptions } from './inspect-phone-options';

it.each([
  true,
  false,
])('checks lower-ranked options within the remaining budget when both top listings sell out (available: %s)', async (available) => {
  const [first, second, third, fourth, fifth] = [
    'first',
    'second',
    'third',
    'fourth',
    'fifth',
  ].map((id) => ({ id, name: 'iPhone 16' }) as ChatProductResult);
  const soldOut = {
    facts: { failure: 'out_of_stock' as const, min: undefined },
  };
  const eligible = { facts: { failure: undefined, min: 650000 } };
  const inspect = vi.fn(async ({ id }: ChatProductResult) =>
    id === fourth.id && available ? eligible : soldOut
  );
  const result = await inspectPhoneOptions({
    preferred: first,
    tied: [first, second],
    alternatives: [third, fourth, fifth],
    checkTies: true,
    inspect,
  });
  expect(result).toEqual(
    available
      ? { status: 'inspected', value: eligible }
      : { status: 'incomplete' }
  );
  expect(inspect.mock.calls.map(([item]) => item.id)).toEqual(
    [first, second, third, fourth].map(({ id }) => id)
  );
});

it('bounds inspections and keeps an unresolved group ambiguous', async () => {
  const name = 'iPhone 16';
  const item = { id: '1', name } as ChatProductResult;
  const inspect = vi.fn(async () => ({ facts: null }));
  const options = {
    preferred: item,
    tied: [],
    alternatives: [],
    checkTies: true,
    inspect,
  };
  await expect(
    inspectPhoneOptions({ ...options, tied: Array(5).fill(item) })
  ).resolves.toEqual({ status: 'ambiguous' });
  expect(inspect).not.toHaveBeenCalled();
  await expect(
    inspectPhoneOptions({ ...options, alternatives: Array(10).fill(item) })
  ).resolves.toEqual({ status: 'incomplete' });
  expect(inspect).toHaveBeenCalledTimes(4);
  await expect(
    inspectPhoneOptions({ ...options, alternatives: [item] })
  ).resolves.toEqual({
    status: 'inspected',
    value: { facts: null },
  });
  expect(inspect).toHaveBeenCalledTimes(6);
});

it.each([
  'out_of_stock',
  'over_budget',
] as const)('reports the verified result when two tied listings are both %s', async (failure) => {
  const tied = ['first', 'second'].map(
    (id) => ({ id, name: 'iPhone 16' }) as ChatProductResult
  );
  const inspected = { facts: { failure, min: undefined } };
  const inspect = vi.fn().mockResolvedValue(inspected);
  await expect(
    inspectPhoneOptions({
      preferred: tied[0],
      tied,
      alternatives: [],
      checkTies: true,
      inspect,
    })
  ).resolves.toEqual({ status: 'inspected', value: inspected });
});
