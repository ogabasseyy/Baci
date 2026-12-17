import { expect, it, vi } from 'vitest';
import { preparePhoneSearch } from './prepare-phone-search';

const search = vi.hoisted(() => vi.fn());
vi.mock('@/ai/chat-catalog-handlers', () => ({ handleSearchProducts: search }));
it('overlaps only canonical identifiers and reuses only an exact search in the same turn', async () => {
  search.mockResolvedValue({ products: [] });
  const signal = new AbortController().signal;
  const turn = preparePhoneSearch(
    { merchantId: 'store-a' },
    signal,
    'I want iPhone 12 vs iPhone 13 for my daughter'
  );
  expect(search).toHaveBeenCalledTimes(2);
  expect(search).toHaveBeenCalledWith(
    { query: 'iphone 12' },
    { merchantId: 'store-a' },
    expect.any(AbortSignal),
    'ranked-option-price'
  );
  await turn('iphone 12');
  expect(search).toHaveBeenCalledTimes(2);
  await turn('iphone 12', 200);
  await turn('iphone 13 red');
  expect(search).toHaveBeenCalledTimes(4);
  const other = preparePhoneSearch(
    { merchantId: 'store-b' },
    signal,
    'How much?'
  );
  await other('iphone 12');
  expect(search).toHaveBeenLastCalledWith(
    { query: 'iphone 12' },
    { merchantId: 'store-b' },
    expect.any(AbortSignal),
    'ranked-option-price'
  );
});
it('retries a failed speculative read only when requested', async () => {
  search
    .mockReset()
    .mockRejectedValueOnce(Error())
    .mockResolvedValue({ products: [] });
  const turn = preparePhoneSearch(
    { merchantId: 'store-a' },
    new AbortController().signal,
    'iPhone 13'
  );
  expect(await turn('iphone 13')).toEqual([]);
  expect(search).toHaveBeenCalledTimes(2);
});
it('bounds a stalled speculative read and retries only a needed model', async () => {
  vi.useFakeTimers();
  try {
    search
      .mockReset()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ products: [] });
    const turn = preparePhoneSearch(
      { merchantId: 'store-a' },
      new AbortController().signal,
      'iPhone 13'
    );
    await vi.advanceTimersByTimeAsync(1800);
    const done = vi.fn();
    void turn('iphone 13').then(done);
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalledWith([]);
    expect(search).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('cancels a stalled on-demand read and retries the exact merchant, query and ceiling once', async () => {
  vi.useFakeTimers();
  try {
    search
      .mockReset()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ products: [{ id: 'verified' }] });
    const tenant = {
      merchantId: 'store-b',
      merchantSlug: 'store-b',
      currencyCode: 'USD',
    };
    const lookup = preparePhoneSearch(
      tenant,
      new AbortController().signal,
      'How much?'
    );
    const done = vi.fn();
    void lookup('iphone 13', 300000).then(done);
    await vi.advanceTimersByTimeAsync(1501);
    expect(search.mock.calls[0][2].aborted).toBe(true);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith(
      { query: 'iphone 13', maxPrice: 300000 },
      tenant,
      expect.any(AbortSignal),
      'ranked-option-price'
    );
    expect(done).toHaveBeenCalledWith([{ id: 'verified' }]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
it('reports an unavailable catalog after two stalled reads, without returning empty stock', async () => {
  vi.useFakeTimers();
  try {
    search.mockReset().mockReturnValue(new Promise(() => {}));
    const lookup = preparePhoneSearch(
      { merchantId: 'store-b' },
      new AbortController().signal,
      ''
    );
    const failed = vi.fn();
    void lookup('pixel 8').catch(failed);
    await vi.advanceTimersByTimeAsync(3100);
    expect(failed).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
it('does not retry an explicit error or a cancelled turn', async () => {
  search
    .mockReset()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockReturnValue(new Promise(() => {}));
  const controller = new AbortController();
  const lookup = preparePhoneSearch(
    { merchantId: 'store-b' },
    controller.signal,
    ''
  );
  await expect(lookup('pixel 8')).rejects.toThrow('unavailable');
  const failed = vi.fn();
  void lookup('pixel 8').catch(failed);
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(failed).toHaveBeenCalledOnce();
  expect(search).toHaveBeenCalledTimes(2);
});
