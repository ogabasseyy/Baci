import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRetainedJumiaWebTransport,
  type RetainedJumiaWebOptions,
  type RetainedJumiaWebScope,
} from './create-retained-jumia-web-transport';

function harness(scope: RetainedJumiaWebScope, expiry = Date.now() + 60_000) {
  const controller = new AbortController();
  const consume = vi.fn(() => true);
  const reserve = vi.fn<RetainedJumiaWebOptions['reserve']>(async () => ({
    consume,
  }));
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ ok: true })
  );
  const perform = createRetainedJumiaWebTransport(
    {
      integrationId: 'int',
      merchantId: 'merchant',
      shopId: 'shop',
      countryCode: 'NG',
      marketplaceKey: 'jumia-ng',
      environment: 'production',
    },
    expiry,
    {
      scope,
      environment: 'production',
      signal: controller.signal,
      reserve,
      send,
    }
  );
  return { controller, reserve, consume, send, perform };
}

afterEach(() => vi.useRealTimers());

describe('retained Web quota pacing', () => {
  it('lets fast sequential pagination finish without an avoidable fifth reservation denial', async () => {
    vi.useFakeTimers();
    const { perform, reserve, consume, send } = harness('categories');
    const admissions: number[] = [];
    reserve.mockImplementation(async () => {
      const now = performance.now();
      if (admissions.filter((at) => now - at < 1250).length === 4) return null;
      admissions.push(now);
      return { consume };
    });
    for (let page = 1; page <= 4; page++) {
      await expect(
        perform('GET', `/catalog/categories?page=${page}`, 'synthetic')
      ).resolves.toEqual({ ok: true });
    }
    const fifth = Promise.allSettled([
      perform('GET', '/catalog/categories?page=5', 'synthetic'),
    ]);

    await vi.advanceTimersByTimeAsync(1249);
    expect(reserve).toHaveBeenCalledTimes(4);
    expect(send).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    await expect(fifth).resolves.toEqual([
      { status: 'fulfilled', value: { ok: true } },
    ]);
    expect(admissions).toEqual([0, 0, 0, 0, 1250]);
    expect(consume).toHaveBeenCalledTimes(5);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('counts in-flight reservations across concurrent product preflight operations', async () => {
    vi.useFakeTimers();
    const { perform, reserve, send } = harness('product-preflight');
    const sentAt: number[] = [];
    const held = Promise.withResolvers<void>();
    reserve.mockImplementationOnce(async () => {
      await held.promise;
      return { consume: () => true };
    });
    send.mockImplementation(async () => {
      sentAt.push(performance.now());
      return Response.json({ ok: true });
    });
    const requests = Promise.allSettled(
      [
        '/shops',
        '/catalog/categories?page=1',
        '/catalog/brands?page=1',
        '/catalog/attribute-sets/a',
        '/catalog/attribute-sets/b',
        '/catalog/attribute-sets/c',
        '/catalog/attribute-sets/d',
        '/catalog/attribute-sets/e',
      ].map((path) => perform('GET', path, 'synthetic'))
    );

    await vi.advanceTimersByTimeAsync(200);
    expect(reserve).toHaveBeenCalledTimes(4);
    expect(sentAt).toEqual([0, 0, 0]);
    held.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(sentAt).toEqual([0, 0, 0, 200]);
    await vi.advanceTimersByTimeAsync(1050);
    expect(reserve).toHaveBeenCalledTimes(7);
    expect(sentAt).toEqual([0, 0, 0, 200, 1250, 1250, 1250]);
    await vi.advanceTimersByTimeAsync(200);
    expect(reserve).toHaveBeenCalledTimes(8);
    expect(sentAt).toEqual([0, 0, 0, 200, 1250, 1250, 1250, 1450]);
    expect((await requests).every((item) => item.status === 'fulfilled')).toBe(
      true
    );
  });

  it('cancels a queued page when its request is aborted without spending another slot', async () => {
    vi.useFakeTimers();
    const { perform, controller, reserve, send } = harness('brands');
    const page = () => perform('GET', '/catalog/brands?page=1', 'synthetic');
    await Promise.all([page(), page(), page(), page()]);
    const queued = Promise.allSettled([page()]);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await expect(queued).resolves.toEqual([
      {
        status: 'rejected',
        reason: expect.objectContaining({
          phase: 'not-sent',
          reason: 'cancelled',
        }),
      },
    ]);
    expect(reserve).toHaveBeenCalledTimes(4);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['credential expiry', 1000, 0],
    ['30-second deadline', 60_000, 29_000],
  ])('does not queue when the next slot cannot fit before %s', async (_boundary, expiry, elapsed) => {
    vi.useFakeTimers();
    const { perform, reserve, send } = harness('brands', Date.now() + expiry);
    const page = () => perform('GET', '/catalog/brands?page=1', 'synthetic');
    await vi.advanceTimersByTimeAsync(elapsed);
    await Promise.all([page(), page(), page(), page()]);
    await expect(page()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'admission',
    });
    expect(reserve).toHaveBeenCalledTimes(4);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('does not retry or send when a reservation settles without a grant', async () => {
    vi.useFakeTimers();
    const { perform, reserve, send } = harness('brands');
    const page = () => perform('GET', '/catalog/brands?page=1', 'synthetic');
    reserve.mockResolvedValueOnce(null);
    await expect(page()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'admission',
    });
    expect(reserve).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    await Promise.all([page(), page(), page()]);
    const queued = Promise.allSettled([page()]);
    await vi.advanceTimersByTimeAsync(1249);
    expect(reserve).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    await expect(queued).resolves.toEqual([
      { status: 'fulfilled', value: { ok: true } },
    ]);
    expect(reserve).toHaveBeenCalledTimes(5);
    expect(send).toHaveBeenCalledTimes(4);
  });
});
