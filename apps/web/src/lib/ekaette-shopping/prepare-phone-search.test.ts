import { expect, it, vi } from 'vitest';
import { preparePhoneSearch } from './prepare-phone-search';

const search = vi.hoisted(() => vi.fn());
vi.mock('@/ai/chat-catalog-handlers', () => ({ handleSearchProducts: search }));
it('overlaps only canonical identifiers and reuses only an exact search in the same turn', async () => {
  search.mockResolvedValue({ products: [] });
  const signal = new AbortController().signal;
  const turn = preparePhoneSearch(
    'store-a',
    signal,
    'I want iPhone 12 vs iPhone 13 for my daughter'
  );
  expect(search).toHaveBeenCalledTimes(2);
  expect(search).toHaveBeenCalledWith(
    { query: 'iphone 12' },
    { merchantId: 'store-a' },
    signal,
    'ranked-option-price'
  );
  await turn('iphone 12');
  expect(search).toHaveBeenCalledTimes(2);
  await turn('iphone 12', 200);
  await turn('iphone 13 red');
  expect(search).toHaveBeenCalledTimes(4);
  const other = preparePhoneSearch('store-b', signal, 'How much?');
  await other('iphone 12');
  expect(search).toHaveBeenLastCalledWith(
    { query: 'iphone 12' },
    { merchantId: 'store-b' },
    signal,
    'ranked-option-price'
  );
});
it('retries a failed speculative read only when requested', async () => {
  search
    .mockReset()
    .mockRejectedValueOnce(Error())
    .mockResolvedValue({ products: [] });
  const turn = preparePhoneSearch(
    'store-a',
    new AbortController().signal,
    'iPhone 13'
  );
  expect(await turn('iphone 13')).toEqual([]);
  expect(search).toHaveBeenCalledTimes(2);
});
