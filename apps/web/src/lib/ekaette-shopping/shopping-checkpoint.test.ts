import { expect, it, vi } from 'vitest';
import { shoppingCheckpoint } from './shopping-checkpoint';

const redis = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('@/lib/redis', () => ({ getRedis: () => redis }));
const token = 'ek1.02020202-2222-4444-8888-123456789012';
it('rejects malformed identifiers, corrupt records and failed writes', async () => {
  const store = shoppingCheckpoint('store');
  expect(await store.read('bad')).toBeUndefined();
  expect(redis.get).not.toHaveBeenCalled();
  redis.get.mockResolvedValueOnce({
    version: 1,
    targets: [],
    budget: null,
    price: 1,
  });
  expect(await store.read(token)).toBeUndefined();
  redis.set.mockRejectedValueOnce(new Error('offline'));
  expect(
    await store.write({ version: 1, targets: [], budget: null })
  ).toBeUndefined();
});
it('scopes private chat history by merchant and conversation', async () => {
  for (const id of [1, 2, undefined])
    await shoppingCheckpoint('shop', id).read(token);
  expect(new Set(redis.get.mock.calls.slice(-3).map(([key]) => key)).size).toBe(
    3
  );
});

it('binds a pending field to the delivered question, without retaining the message or trusting a different prompt', async () => {
  const store = shoppingCheckpoint('merchant');
  const question = 'What are you comfortable spending?';
  redis.set.mockResolvedValueOnce('OK');
  const key = await store.write(
    {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: null, missingDecisionInput: 'budget' },
    },
    question
  );
  const stored = redis.set.mock.lastCall?.[1];
  expect(JSON.stringify(stored)).not.toContain(question);
  redis.get.mockResolvedValue(stored);
  expect(
    (await store.read(key, question))?.coaching?.missingDecisionInput
  ).toBe('budget');
  expect(
    (await store.read(key, 'How much was debited?'))?.coaching
      ?.missingDecisionInput
  ).toBeUndefined();
});
it('does not turn a verified pending question into permission to plan an unrelated debit', async () => {
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const { hasPendingReceipt } = await import('./shopping-checkpoint');
  const store = shoppingCheckpoint('store');
  redis.set.mockResolvedValueOnce('OK');
  const question = 'Which models would you like to compare?';
  const id = await store.write(
    {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'camera', missingDecisionInput: 'candidates' },
    },
    question
  );
  redis.get.mockResolvedValueOnce(redis.set.mock.lastCall?.[1]);
  const prior = await store.read(id, question);
  expect(hasPendingReceipt(prior)).toBe(true);
  expect(
    publicShoppingScope(
      [{ role: 'user', content: 'I was debited less than ₦50,000' }],
      prior
    )
  ).toBe(false);
});
