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
