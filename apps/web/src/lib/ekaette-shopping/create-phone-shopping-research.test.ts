import { afterEach, expect, it, vi } from 'vitest';
import { createPhoneShoppingResearch } from './create-phone-shopping-research';

const mocks = vi.hoisted(() => ({
  admit: vi.fn(),
  research: vi.fn(),
  after: vi.fn(),
}));
vi.mock('./admit-paid-phone-shopping', () => ({
  admitPaidPhoneShopping: mocks.admit,
}));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mocks.research,
}));

const product = {
  id: 'product-1',
  name: 'iPhone 15',
  price: 450000,
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  image_url: null,
  status: 'active',
  stock: 1,
};
const topic = 'camera specifications';

afterEach(() => vi.resetAllMocks());

it('uses an existing paid admission without repeating it', async () => {
  const controller = new AbortController();
  await createPhoneShoppingResearch(
    'merchant-1',
    controller.signal,
    true
  )(product, topic);
  expect(mocks.admit).not.toHaveBeenCalled();
  expect(mocks.research).toHaveBeenCalledWith(
    expect.objectContaining({ product, topic })
  );
});

it('does not start research when admission is denied', async () => {
  mocks.admit.mockResolvedValue(false);
  const controller = new AbortController();
  await expect(
    createPhoneShoppingResearch(
      'merchant-1',
      controller.signal,
      false
    )(product, topic)
  ).resolves.toBeNull();
  expect(mocks.admit).toHaveBeenCalledExactlyOnceWith('merchant-1');
  expect(mocks.research).not.toHaveBeenCalled();
});

it('does not request admission if the turn was already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    createPhoneShoppingResearch(
      'merchant-1',
      controller.signal,
      false
    )(product, topic)
  ).resolves.toBeNull();
  expect(mocks.admit).not.toHaveBeenCalled();
  expect(mocks.research).not.toHaveBeenCalled();
});

it('does not start research if the turn aborts while checking admission', async () => {
  const controller = new AbortController();
  mocks.admit.mockImplementation(async () => {
    controller.abort();
    return true;
  });
  await expect(
    createPhoneShoppingResearch(
      'merchant-1',
      controller.signal,
      false
    )(product, topic)
  ).resolves.toBeNull();
  expect(mocks.research).not.toHaveBeenCalled();
});

it.each([
  'turn',
  'research timeout',
] as const)('forwards cancellation from the %s signal', async (source) => {
  const turn = new AbortController();
  const timeout = new AbortController();
  const timeoutSpy = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(timeout.signal);
  try {
    await createPhoneShoppingResearch(
      'merchant-1',
      turn.signal,
      true
    )(product, topic);
    expect(timeoutSpy).toHaveBeenCalledWith(6000);
    const supplied = mocks.research.mock.calls[0]?.[0]
      .abortSignal as AbortSignal;
    expect(supplied.aborted).toBe(false);
    (source === 'turn' ? turn : timeout).abort();
    expect(supplied.aborted).toBe(true);
  } finally {
    timeoutSpy.mockRestore();
  }
});

it('leaves time for the verified cart cards when optional research stalls', async () => {
  vi.useFakeTimers();
  try {
    mocks.research.mockReturnValue(new Promise(() => {}));
    const turn = new AbortController();
    const lookup = createPhoneShoppingResearch(
      'merchant-1',
      turn.signal,
      true,
      Date.now() + 2000
    );
    const result = lookup(product, topic);
    const done = vi.fn();
    void result.then(done);
    await vi.advanceTimersByTimeAsync(1750);
    expect(done).toHaveBeenCalledWith(null);
    expect(turn.signal.aborted).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it('skips optional research after the response deadline reserve is reached', async () => {
  await createPhoneShoppingResearch(
    'merchant-1',
    new AbortController().signal,
    true,
    Date.now() + 100
  )(product, topic);
  expect(mocks.research).not.toHaveBeenCalled();
});
it('keeps time for synthesis and response delivery when research ignores cancellation', async () => {
  vi.useFakeTimers();
  try {
    mocks.research.mockReturnValue(new Promise(() => {}));
    const research = createPhoneShoppingResearch(
      'merchant-1',
      new AbortController().signal,
      true,
      Date.now() + 5000,
      undefined,
      3300
    );
    const done = vi.fn();
    void research(product, topic).then(done);
    await vi.advanceTimersByTimeAsync(1200);
    expect(done).toHaveBeenCalledWith(null);
  } finally {
    vi.useRealTimers();
  }
});

vi.mock('next/server', () => ({ after: mocks.after }));
it('serves buying decisions from cached evidence and starts public research in parallel with reasoning', async () => {
  const research = createPhoneShoppingResearch(
    'merchant-1',
    new AbortController().signal,
    true,
    Date.now() + 10000,
    undefined,
    3300,
    true
  );
  mocks.research
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ verified: true });
  expect(await research(product, topic)).toBeNull();
  expect(mocks.research).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ cacheOnly: true })
  );
  expect(mocks.research).toHaveBeenCalledTimes(2);
  expect(mocks.after).toHaveBeenCalledTimes(1);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.research).toHaveBeenCalledTimes(2);
  expect(mocks.research.mock.calls[1][0].cacheOnly).toBeFalsy();
});
it('returns verified evidence immediately without new research', async () => {
  const research = createPhoneShoppingResearch(
    'merchant-1',
    new AbortController().signal,
    true,
    Date.now() + 10000,
    undefined,
    3300,
    true
  );
  mocks.research.mockResolvedValueOnce({ verified: true });
  expect(await research(product, topic)).toEqual({ verified: true });
  expect(mocks.research).toHaveBeenCalledWith(
    expect.objectContaining({ cacheOnly: true })
  );
  expect(mocks.after).not.toHaveBeenCalled();
});

it('lets slow technical evidence finish for later use without blocking reasoning', async () => {
  vi.useFakeTimers();
  try {
    let finish: () => void = () => {};
    mocks.research.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const lookup = createPhoneShoppingResearch(
      'merchant-1',
      new AbortController().signal,
      true,
      Date.now() + 10000,
      undefined,
      3300
    );
    const done = vi.fn();
    void lookup(product, topic).then(done);
    await vi.advanceTimersByTimeAsync(1500);
    expect(done).toHaveBeenCalledWith(null);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    finish();
    await mocks.after.mock.calls[0][0]();
  } finally {
    vi.useRealTimers();
  }
});

it('recovers verified same-topic facts when a narrower follow-up search fails', async () => {
  const lookup = createPhoneShoppingResearch(
    'm',
    new AbortController().signal,
    true,
    Date.now() + 10000,
    'motion',
    3300
  );
  const facts = { summary: 'Verified camera facts' };
  mocks.research
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(facts);
  expect(await lookup(product, topic)).toEqual(facts);
  expect(mocks.research).toHaveBeenLastCalledWith(
    expect.objectContaining({
      cacheOnly: true,
      focus: undefined,
      product,
      topic,
    })
  );
});

it.each([
  undefined,
  'motion',
] as const)('shares pending topic evidence with focus %s', async (focus) => {
  const signal = new AbortController().signal;
  const args = [
    'same-store',
    signal,
    true,
    Date.now() + 10000,
    undefined,
    3300,
  ] as const;
  let finish: (v: unknown) => void = () => {};
  mocks.research.mockResolvedValueOnce(null).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  await createPhoneShoppingResearch(...args, true)(product, topic);
  if (focus)
    mocks.research.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  const answer = createPhoneShoppingResearch(
    args[0],
    signal,
    true,
    args[3],
    focus,
    3300
  )(product, topic);
  finish({ summary: 'From the manufacturer' });
  expect(await answer).toEqual({ summary: 'From the manufacturer' });
  expect(mocks.research).toHaveBeenCalledTimes(focus ? 4 : 2);
});
