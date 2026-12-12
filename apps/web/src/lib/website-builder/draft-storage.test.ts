import { expect, it, vi } from 'vitest';
import { isPrivateDraftStorage } from './draft-storage';

it('observes a committed cutover on the next operation with no cached decision', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({
      error: { code: 'P0001', message: 'OPERATION_FAILED' },
    })
    .mockResolvedValueOnce({ error: null, data: null });
  expect(await isPrivateDraftStorage({ rpc })).toBe(false);
  expect(await isPrivateDraftStorage({ rpc })).toBe(true);
  expect(rpc).toHaveBeenCalledWith('builder_require_private_storage', {});
  expect(rpc).toHaveBeenCalledTimes(2);
});
it.each([
  { code: '42501', message: 'OPERATION_FAILED' },
  { code: 'P0001', message: 'other' },
  undefined,
])('never falls back on an unexpected response %j', async (error) => {
  await expect(
    isPrivateDraftStorage({ rpc: vi.fn().mockResolvedValue({ error }) })
  ).rejects.toThrow('Draft storage unavailable');
});
