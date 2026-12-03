import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runJumiaPreflightPage } from './run-jumia-preflight-page';

const terminalPage = { products: [], isLastPage: true, nextToken: null };

function setup() {
  const scope = { bindingId: 'run-1', shopId: 'shop-1', sellerSku: 'sku-1' };
  const claim = {
    scope,
    checkpoint: {
      scope: { ...scope },
      pageCap: 32,
      successfulPages: 1,
      expectedCursor: ' opaque +/= ',
      tokenHistory: [' opaque +/= '],
    },
  };
  const controller = new AbortController();
  const budget = {
    deadline: performance.now() + 50,
    signal: controller.signal,
  };
  const consume = vi.fn<() => boolean>().mockReturnValue(true);
  type Dependencies = Parameters<typeof runJumiaPreflightPage>[2];
  const reserve = vi
    .fn<Dependencies['reserve']>()
    .mockResolvedValue({ consume });
  const getPage = vi.fn<Dependencies['getPage']>(
    async (_query, _budget, admit) =>
      admit()
        ? {
            kind: 'success',
            body: { products: [], isLastPage: false, nextToken: ' next +/= ' },
          }
        : { kind: 'temporary-failure' }
  );
  const run = () => runJumiaPreflightPage(claim, budget, { reserve, getPage });
  return { claim, controller, budget, consume, reserve, getPage, run };
}

describe('runJumiaPreflightPage', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('never accepts even a terminal payload if the transport omits quota admission', async () => {
    const { consume, getPage, run } = setup();
    getPage.mockResolvedValueOnce({ kind: 'success', body: terminalPage });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(consume).not.toHaveBeenCalled();
  });

  it('does not offer a second admission or leave a permit available after returning', async () => {
    const { consume, getPage, run } = setup();
    let saved: () => boolean = () => false;
    getPage.mockImplementationOnce(async (_query, _budget, admit) => {
      saved = admit;
      expect(admit()).toBe(true);
      expect(admit()).toBe(false);
      return { kind: 'success', body: terminalPage };
    });
    await expect(run()).resolves.toEqual({ kind: 'absent' });
    expect(saved()).toBe(false);
    expect(consume).toHaveBeenCalledOnce();
  });

  it('closes unused quota admission when the transport returns without a send', async () => {
    const { consume, getPage, run } = setup();
    let saved: () => boolean = () => false;
    getPage.mockImplementationOnce(async (_query, _budget, admit) => {
      saved = admit;
      return { kind: 'temporary-failure' };
    });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(saved()).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it('consumes once immediately before the exact authorized lookup and preserves the checkpoint', async () => {
    const { claim, budget, consume, reserve, getPage, run } = setup();
    const original = structuredClone(claim.checkpoint);
    Object.freeze(claim.checkpoint.tokenHistory);
    Object.freeze(claim.checkpoint);
    const events: string[] = [];
    consume.mockImplementation(() => {
      events.push('consume');
      queueMicrotask(() => events.push('microtask'));
      return true;
    });
    getPage.mockImplementation(async (_query, _budget, admit) => {
      expect(admit()).toBe(true);
      events.push('GET');
      return {
        kind: 'success',
        body: { products: [], isLastPage: false, nextToken: ' next +/= ' },
      };
    });

    await expect(run()).resolves.toEqual({
      kind: 'continue',
      nextCursor: ' next +/= ',
    });

    expect(events).toEqual(['consume', 'GET', 'microtask']);
    expect(reserve).toHaveBeenCalledExactlyOnceWith({
      deadline: budget.deadline,
      signal: expect.any(AbortSignal),
    });
    expect(getPage).toHaveBeenCalledExactlyOnceWith(
      { shopId: 'shop-1', sellerSku: 'sku-1', cursor: ' opaque +/= ' },
      reserve.mock.calls[0]?.[0],
      expect.any(Function)
    );
    expect(claim.checkpoint).toEqual(original);
  });

  it.each([
    'denied',
    'invalid',
    'expired or consumed',
    'quota rejection',
  ] as const)('does not dispatch with %s quota', async (mode) => {
    const { consume, reserve, getPage, run } = setup();
    if (mode === 'denied') reserve.mockResolvedValue(null);
    if (mode === 'invalid')
      reserve.mockResolvedValue({ consume: undefined } as never);
    if (mode === 'expired or consumed') consume.mockReturnValue(false);
    if (mode === 'quota rejection')
      reserve.mockRejectedValue(new Error('private'));

    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(getPage).toHaveBeenCalledTimes(
      mode === 'expired or consumed' ? 1 : 0
    );
    expect(consume).toHaveBeenCalledTimes(
      mode === 'expired or consumed' ? 1 : 0
    );
  });

  it.each([
    'missing',
    'expired',
    'aborted',
  ] as const)('does not even reserve with a %s deadline', async (mode) => {
    const { controller, budget, reserve, consume, getPage, run } = setup();
    if (mode === 'missing') budget.deadline = undefined as never;
    if (mode === 'expired') budget.deadline = performance.now();
    if (mode === 'aborted') controller.abort();

    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(reserve).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(getPage).not.toHaveBeenCalled();
  });

  it('stops waiting for quota at the deadline and does not consume a late grant', async () => {
    const { consume, reserve, getPage, run } = setup();
    let grant: () => void = () => undefined;
    reserve.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = () => resolve({ consume });
        })
    );
    const result = run();

    await vi.advanceTimersByTimeAsync(50);
    await expect(result).resolves.toEqual({ kind: 'defer' });
    grant();
    await Promise.resolve();
    expect(consume).not.toHaveBeenCalled();
    expect(getPage).not.toHaveBeenCalled();
  });

  it.each([
    'deadline',
    'caller abort',
  ] as const)('ignores late success when the GET ignores %s', async (mode) => {
    const { controller, getPage, run } = setup();
    let finish: () => void = () => undefined;
    getPage.mockImplementation(
      (_query, _budget, admit) =>
        new Promise((resolve) => {
          expect(admit()).toBe(true);
          finish = () =>
            resolve({
              kind: 'success',
              body: terminalPage,
            });
        })
    );
    const result = run();
    await vi.advanceTimersByTimeAsync(0);
    expect(getPage).toHaveBeenCalledTimes(1);
    if (mode === 'deadline') await vi.advanceTimersByTimeAsync(50);
    else controller.abort();

    await expect(result).resolves.toEqual({ kind: 'defer' });
    expect(getPage.mock.calls[0]?.[1].signal.aborted).toBe(true);
    finish();
    await Promise.resolve();
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    'transport rejection',
    'rate limit',
  ] as const)('defers %s without retrying', async (mode) => {
    const { getPage, run } = setup();
    if (mode === 'transport rejection')
      getPage.mockRejectedValue(new Error('private'));
    else getPage.mockResolvedValue({ kind: 'temporary-failure' });

    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    'scope',
    'cursor',
  ] as const)('blocks a mismatched checkpoint %s before quota', async (mode) => {
    const { claim, reserve, getPage, run } = setup();
    if (mode === 'scope') claim.checkpoint.scope.shopId = 'wrong';
    else claim.checkpoint.expectedCursor = 'wrong';

    await expect(run()).resolves.toEqual({ kind: 'blocked' });
    expect(reserve).not.toHaveBeenCalled();
    expect(getPage).not.toHaveBeenCalled();
  });

  it('blocks malformed successful content without disclosing the body', async () => {
    const { getPage, run } = setup();
    getPage.mockImplementationOnce(async (_query, _budget, admit) => {
      expect(admit()).toBe(true);
      return { kind: 'success', body: { raw: 'private' } };
    });
    await expect(run()).resolves.toEqual({ kind: 'blocked' });
  });

  it('uses only the scope and cursor captured before waiting for quota', async () => {
    const { claim, reserve, consume, getPage, run } = setup();
    reserve.mockImplementation(async () => {
      claim.scope.shopId = 'changed';
      claim.checkpoint.scope.shopId = 'changed';
      claim.checkpoint.expectedCursor = 'changed';
      claim.checkpoint.tokenHistory[0] = 'changed';
      return { consume };
    });
    getPage.mockImplementationOnce(async (_query, _budget, admit) => {
      expect(admit()).toBe(true);
      return { kind: 'success', body: terminalPage };
    });

    await expect(run()).resolves.toEqual({ kind: 'absent' });
    expect(getPage).toHaveBeenCalledWith(
      { shopId: 'shop-1', sellerSku: 'sku-1', cursor: ' opaque +/= ' },
      expect.anything(),
      expect.any(Function)
    );
  });
});
