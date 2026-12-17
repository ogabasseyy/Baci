import { beforeEach, expect, it, vi } from 'vitest';
import { requestProductLcpHint } from './request-product-lcp-hint';

const readHint = vi.hoisted(() => vi.fn());
vi.mock('@/lib/cached-data', () => ({ getCachedProductLcpHint: readHint }));
beforeEach(() => {
  readHint.mockReset();
});

it('shares a pending hint and scopes the lookup to the supplied product and merchant', async () => {
  const hint = { id: 'id-1' };
  readHint.mockResolvedValue(hint);
  const first = requestProductLcpHint('store-a', 'phone');
  expect(await Promise.all([first.preload(), first.read()])).toEqual([
    hint,
    hint,
  ]);
  expect(readHint).toHaveBeenCalledOnce();
  expect(readHint).toHaveBeenCalledWith('store-a', 'phone', {
    includeVariants: true,
  });
  await requestProductLcpHint('store-b', 'phone').read();
  await requestProductLcpHint('store-a', 'laptop').read();
  expect(readHint).toHaveBeenCalledTimes(3);
});

it('shares one retry across route readers when speculative loading fails', async () => {
  readHint
    .mockRejectedValueOnce(new Error('transient'))
    .mockResolvedValue(null);
  const slot = requestProductLcpHint('store', 'phone');
  await expect(slot.preload()).rejects.toThrow('transient');
  expect(await Promise.all([slot.read(), slot.read()])).toEqual([null, null]);
  expect(readHint).toHaveBeenCalledTimes(2);
});

it('does not retry an authoritative lookup when rendering starts first', async () => {
  readHint.mockRejectedValue(new Error('unavailable'));
  const slot = requestProductLcpHint('store', 'phone');
  await expect(slot.read()).rejects.toThrow('unavailable');
  await expect(slot.preload()).rejects.toThrow('unavailable');
  await expect(slot.read()).rejects.toThrow('unavailable');
  expect(readHint).toHaveBeenCalledOnce();
});
