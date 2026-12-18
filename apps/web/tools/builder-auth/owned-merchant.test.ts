import { expect, it, vi } from 'vitest';
import { getOwnedMerchant, getOwnedMerchantDetails } from './owned-merchant.ts';
import { getLinkedUser } from './user-client.ts';

vi.mock('./user-client.ts', () => ({ getLinkedUser: vi.fn() }));

const config = { url: 'https://synthetic.supabase.co', anonKey: 'synthetic' };
const actor = 'synthetic-owner';

function linked(rows: Array<{ id: string; business_name?: string }>) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    limit: vi.fn(async () => ({ data: rows, error: null })),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const from = vi.fn(() => query);
  vi.mocked(getLinkedUser).mockResolvedValueOnce({
    actorUserId: actor,
    client: { from },
  } as never);
  return { query, from };
}

it('resolves at most one merchant from the verified linked user', async () => {
  const f = linked([{ id: 'merchant' }]);
  await expect(
    getOwnedMerchant(config, 'synthetic-token', actor, 'merchant')
  ).resolves.toBe('merchant');
  expect(getLinkedUser).toHaveBeenCalledWith(config, 'synthetic-token');
  expect(f.from).toHaveBeenCalledWith('merchants');
  expect(f.query.eq.mock.calls).toEqual([
    ['user_id', actor],
    ['id', 'merchant'],
  ]);
  expect(f.query.limit).toHaveBeenCalledWith(2);
});

it('rejects linked actor mismatch before merchant lookup', async () => {
  const from = vi.fn();
  vi.mocked(getLinkedUser).mockResolvedValueOnce({
    actorUserId: 'other-owner',
    client: { from },
  } as never);
  await expect(
    getOwnedMerchant(config, 'synthetic-token', actor)
  ).rejects.toThrow('Reconnect Baci to continue.');
  expect(from).not.toHaveBeenCalled();
});

it('rejects ambiguous merchant ownership', async () => {
  linked([{ id: 'first' }, { id: 'second' }]);
  await expect(
    getOwnedMerchant(config, 'synthetic-token', actor)
  ).rejects.toThrow('Unable to resolve Baci ownership.');
});

it('uses the same verified ownership lookup for the display name', async () => {
  const f = linked([{ id: 'shop', business_name: 'Orbit & Co' }]);
  await expect(
    getOwnedMerchantDetails(config, 'token', actor, 'shop')
  ).resolves.toEqual({ id: 'shop', business_name: 'Orbit & Co' });
  expect(f.query.select).toHaveBeenCalledWith('id,business_name');
  expect(f.query.eq.mock.calls).toEqual([
    ['user_id', actor],
    ['id', 'shop'],
  ]);
});
