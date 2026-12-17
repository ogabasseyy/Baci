import { expect, it, vi } from 'vitest';
import { createPhoneShoppingResearch } from './create-phone-shopping-research';

const mocks = vi.hoisted(() => ({ research: vi.fn(), after: vi.fn() }));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mocks.research,
}));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('./admit-paid-phone-shopping', () => ({
  admitPaidPhoneShopping: vi.fn(),
}));
it('uses verified same-topic evidence immediately while a focused search is still running', async () => {
  vi.useFakeTimers();
  try {
    const result = { summary: 'Manufacturer data' };
    let resolveSearch: () => void = () => {};
    const slow = new Promise<void>((resolve) => {
      resolveSearch = resolve;
    });
    mocks.research.mockImplementation(({ cacheOnly, focus }) =>
      cacheOnly ? Promise.resolve(focus ? null : result) : slow
    );
    const done = vi.fn();
    const lookup = createPhoneShoppingResearch(
      'other-store',
      new AbortController().signal,
      true,
      Date.now() + 10000,
      'motion',
      3300
    );
    const task = lookup(product, 'camera specifications').then(done);
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalledWith(result);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    resolveSearch();
    await task;
    await mocks.after.mock.calls[0][0]();
  } finally {
    vi.useRealTimers();
  }
});
it('prefers an already verified focused answer over a broad cache hit', async () => {
  const signal = new AbortController().signal;
  const focused = { summary: 'Focused' };
  mocks.research.mockImplementation(({ focus }) =>
    Promise.resolve(focus ? focused : { summary: 'Broad' })
  );
  const answer = await createPhoneShoppingResearch(
    'm',
    signal,
    true,
    Date.now() + 11000,
    'motion',
    3300
  )(
    {
      id: 'p2',
      name: 'Pixel 7',
      price: 1,
      brand: 'Google',
      category: 'Phones',
      description: null,
      image_url: null,
      status: 'active',
      stock: 1,
    },
    'camera specifications'
  );
  expect(answer).toEqual(focused);
});

const product = {
  id: 'p1',
  name: 'Pixel 8',
  price: 1,
  brand: 'Google',
  category: 'Phones',
  description: null,
  image_url: null,
  status: 'active',
  stock: 1,
};
const topic = 'camera specifications';
it('uses only cached manufacturer evidence while both Sol credentials are cooling down', async () => {
  const { recordProviderFailure, resetProviderCooldowns } = await import(
    '@/ai/provider-cooldown'
  );
  const { OGABASSEY_CHAT_MODEL_ID } = await import(
    '@/app/api/chat/ogabassey-model-providers'
  );
  try {
    recordProviderFailure(`openai:${OGABASSEY_CHAT_MODEL_ID}`, {
      statusCode: 429,
    });
    mocks.research.mockReset().mockResolvedValue(null);
    const lookup = createPhoneShoppingResearch(
      'store',
      new AbortController().signal,
      true
    );
    await lookup(product, topic);
    expect(mocks.research).toHaveBeenCalledTimes(1);
    expect(mocks.research).toHaveBeenCalledWith(
      expect.objectContaining({ cacheOnly: true })
    );
  } finally {
    resetProviderCooldowns();
  }
});
