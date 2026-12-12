import { expect, it, vi } from 'vitest';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import { work } from './web-order-expo-acceptance.test-support';
import { readJumiaExpoAck } from './web-order-expo-ack';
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

it('accepts only bounded plain pending records for the requested order without invoking accessors', () => {
  const {
    leaseId,
    jumiaOrderId,
    canonicalId,
    attemptId: nonce,
    expiresAt,
  } = work().claim;
  const request = { leaseId, jumiaOrderId, canonicalId };
  const args = { action: 'pending', request } as const;
  const value = {
    ...request,
    status: 'pending',
    nonce,
    expiresAt,
    ticketIds: [null, 'ticket'],
  };
  const recovered = readJumiaExpoAck(value, args);
  expect(recovered).toEqual(value);
  expect(recovered).not.toBe(value);
  const get = vi.fn();
  for (const invalid of [
    { ...value, leaseId: nonce },
    { ...value, expiresAt: Number.NaN },
    { ...value, nonce: 'bad' },
    { ...value, ticketIds: ['dup', 'dup'] },
    { ...value, ticketIds: [null] },
    { ...value, ticketIds: Array(101).fill('t') },
    { ...value, ticketIds: Object.defineProperty(['id'], '0', { get }) },
    { ...value, ticketIds: new Proxy(['id'], { get }) },
    Object.defineProperty({ ...value }, 'nonce', { get }),
    Object.defineProperty({ ...value }, 'then', { get }),
  ])
    expect(readJumiaExpoAck(invalid, args)).toBeNull();
  expect(get).not.toHaveBeenCalled();
});
