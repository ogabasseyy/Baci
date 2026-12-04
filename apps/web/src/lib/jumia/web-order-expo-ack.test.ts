import { expect, it, vi } from 'vitest';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import { work } from './web-order-expo-acceptance.test-support';
import { native } from './web-order-native-oauth-effects.test-helpers';

vi.mock('@/env', () => ({}));

it('discards a malformed native SQL scalar before Promise assimilation can substitute a terminal read', async () => {
  const f = native(null);
  const { leaseId, jumiaOrderId, canonicalId } = work().claim;
  const scope = { leaseId, jumiaOrderId, canonicalId };
  const getter = vi.fn(
    () => (resolve: (value: unknown) => void) =>
      resolve({ ...scope, status: 'no-reachable-devices' })
  );
  const forged = Object.defineProperty({}, 'then', { get: getter });
  const normal = f.query.getMockImplementation();
  f.query.mockImplementation((sql, values) => {
    if (
      sql ===
      'SELECT jumia_order_private.order_expo_terminal($1::text,$2::jsonb) AS result'
    )
      return Promise.resolve({ command: 'SELECT', rows: [{ result: forged }] });
    if (!normal) throw Error('missing fixture');
    return normal(sql, values);
  });
  const execute = createJumiaWebOrderCommitExecutor(f.acquire);
  await expect(
    execute('order_expo_terminal', { action: 'read', request: scope }, f.signal)
  ).rejects.toThrow();
  expect(getter).not.toHaveBeenCalled();
  expect(f.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});
