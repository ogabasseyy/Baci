import { expect, it, vi } from 'vitest';
import { readChatCatalogVariants } from './read-chat-catalog-variants';

const first = { id: 'sku-1', product_id: 'p' };
const last = { id: 'sku-2', product_id: 'p' };
function catalog(data: unknown, count: number | null = 2) {
  const range = vi.fn().mockResolvedValue({ data, count, error: null });
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ count: 2, data: [first], error: null })
    .mockReturnValue({ range });
  return { rpc, range };
}
it('continues at the actual page boundary until every option has been verified', async () => {
  const db = catalog([last]);
  expect(await readChatCatalogVariants(db, [])).toEqual([]);
  expect(db.rpc).not.toHaveBeenCalled();
  expect(await readChatCatalogVariants(db, ['p'])).toEqual([first, last]);
  expect(db.range).toHaveBeenCalledWith(1, 1);
  expect(db.rpc).toHaveBeenLastCalledWith(
    'get_storefront_product_variants',
    { p_product_ids: ['p'] },
    { count: 'exact' }
  );
});
it.each([
  [[first], 2],
  [[{ ...last, product_id: 'another' }], 2],
  [[last], 3],
  [[], 2],
  [[last], null],
  [[{}], 2],
] as const)('rejects partial and inconsistent pages %j (total %s)', async (data, total) => {
  await expect(
    readChatCatalogVariants(catalog(data, total), ['p'])
  ).rejects.toThrow(/catalog options/i);
});
