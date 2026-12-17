import { describe, expect, it, vi } from 'vitest';
import { makeJumiaHistoryCatalogReader } from './jumia-history-catalog-reader';
import {
  binding,
  bytes,
  credential,
  ports,
  request,
  response,
} from './jumia-history-catalog-reader.test-fixtures';

const unavailable = { kind: 'unavailable' };
const OTHER = 'a0000000-0000-4000-8000-000000000099';

describe('makeJumiaHistoryCatalogReader', () => {
  it.each([
    'production',
    'staging',
  ] as const)('dispatches the exact %s read after both admissions, preserving the opaque token', async (environment) => {
    const { input, consumeDecodedBytes } = request(' next+ /=%&? # ');
    const pin = { ...binding(), environment };
    const p = ports();
    p.readCredential.mockResolvedValue(credential(input.query, pin));
    const events: string[] = [];
    const quotaConsume = () => {
      events.push('quota consume');
      return true;
    };
    p.reserveQuota.mockImplementation(async () => {
      events.push('quota reserve');
      return { consume: quotaConsume };
    });
    input.admitGet.mockImplementation(() => {
      events.push('GET admit');
      return { consumeDecodedBytes };
    });
    p.sendOnce.mockImplementation(async (url, init) => {
      events.push('send');
      const target = new URL(url);
      const domain = environment === 'staging' ? '-staging' : '';
      expect(target.origin).toBe(`https://vendor-api${domain}.jumia.com`);
      expect(target.pathname).toBe('/catalog/products');
      expect([...target.searchParams]).toEqual([
        ['shopId', input.query.shopId],
        ['sellerSku', input.query.sellerSku],
        ['token', input.query.cursor],
      ]);
      expect(init).toMatchObject({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers: { authorization: 'Bearer synthetic.fixture-token' },
      });
      expect(init).not.toHaveProperty('body');
      return response(url);
    });

    expect(await makeJumiaHistoryCatalogReader(pin, p)(input)).toEqual({
      kind: 'page',
      bytes: bytes('{}'),
    });
    expect(events).toEqual([
      'quota reserve',
      'quota consume',
      'GET admit',
      'send',
    ]);
    expect(consumeDecodedBytes).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('snapshots the independently pinned scope and rejects substituted request scope or query before credential lookup', async () => {
    const { input } = request();
    const pin = structuredClone(binding());
    const p = ports();
    const read = makeJumiaHistoryCatalogReader(pin, p);
    Object.assign(pin, { merchantId: OTHER, environment: 'staging' });
    Object.assign(pin.scope, { sellerSku: 'substituted' });
    const changedScope = { ...input.scope, sellerSku: 'substituted' };
    const changedQuery = { ...input.query, sellerSku: 'substituted' };
    for (const bad of [
      { ...input, scope: changedScope },
      { ...input, query: changedQuery },
      { ...input, scope: changedScope, query: changedQuery },
      { ...input, query: { ...input.query, cursor: 'invalid\0token' } },
    ]) {
      expect(await read(bad)).toEqual(unavailable);
    }
    expect(p.readCredential).not.toHaveBeenCalled();
    expect(await read(input)).toMatchObject({ kind: 'page' });
    expect(p.readCredential.mock.calls[0]?.[0].binding).toEqual(binding());
    expect(
      new URL(p.sendOnce.mock.calls[0]?.[0] ?? '').searchParams.has('token')
    ).toBe(false);
  });

  it.each([
    ['merchantId', OTHER],
    ['integrationId', OTHER],
    ['authorizationId', OTHER],
    ['grantRevision', '15'],
    ['environment', 'staging'],
  ] as const)('rejects a substituted credential %s claim before quota', async (key, value) => {
    const p = ports();
    p.readCredential.mockResolvedValue(
      credential(undefined, { ...binding(), [key]: value })
    );
    expect(
      await makeJumiaHistoryCatalogReader(binding(), p)(request().input)
    ).toEqual(unavailable);
    expect(p.reserveQuota).not.toHaveBeenCalled();
    expect(p.sendOnce).not.toHaveBeenCalled();
  });

  it.each([
    'credential scope',
    'cursor',
    'multiple clients',
    'bearer format',
    'bearer length',
    'expired bearer',
  ])('rejects %s without quota or send', async (problem) => {
    const p = ports();
    const current = credential();
    const substitutions = {
      'credential scope': {
        claims: {
          ...current.claims,
          binding: {
            ...binding(),
            scope: { ...binding().scope, productId: OTHER },
          },
        },
      },
      cursor: {
        claims: {
          ...current.claims,
          query: { ...current.claims.query, cursor: 'different' },
        },
      },
      'multiple clients': { activeBusinessClientCodes: ['jumia-ng', 'other'] },
      'bearer format': { accessToken: 'invalid-token\r\nheader: oops' },
      'bearer length': { accessToken: 'a'.repeat(8_193) },
      'expired bearer': { expiresAt: Date.now() },
    };
    p.readCredential.mockResolvedValue({
      ...current,
      ...substitutions[problem as keyof typeof substitutions],
    });
    expect(
      await makeJumiaHistoryCatalogReader(binding(), p)(request().input)
    ).toEqual(unavailable);
    expect(p.reserveQuota).not.toHaveBeenCalled();
    expect(p.sendOnce).not.toHaveBeenCalled();
  });

  it('refuses to construct an active reader for a non-NG pin or a missing quota port', async () => {
    const p = ports();
    const pin = binding();
    const invalidPin = {
      ...pin,
      scope: { ...pin.scope, countryCode: 'EG' as const },
    };
    expect(
      await makeJumiaHistoryCatalogReader(invalidPin, p)(request().input)
    ).toEqual(unavailable);
    expect(
      await makeJumiaHistoryCatalogReader(pin, {
        ...p,
        reserveQuota: undefined as never,
      })(request().input)
    ).toEqual(unavailable);
    expect(p.readCredential).not.toHaveBeenCalled();
    expect(p.sendOnce).not.toHaveBeenCalled();
  });

  it.each([
    'no grant',
    'reserve rejection',
    'consume denial',
    'GET denial',
  ] as const)('fails closed on %s without retrying or calling the transport', async (failure) => {
    const p = ports();
    const { input } = request();
    if (failure === 'no grant') p.reserveQuota.mockResolvedValue(null);
    if (failure === 'reserve rejection')
      p.reserveQuota.mockRejectedValue(new Error('private quota'));
    if (failure === 'consume denial') p.consume.mockReturnValue(false);
    if (failure === 'GET denial') input.admitGet.mockReturnValue(null);

    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual(
      unavailable
    );
    expect(p.reserveQuota).toHaveBeenCalledTimes(1);
    expect(input.admitGet).toHaveBeenCalledTimes(
      failure === 'GET denial' ? 1 : 0
    );
    expect(p.sendOnce).not.toHaveBeenCalled();
  });

  it('will not reuse a replayed quota receipt on a later read', async () => {
    const p = ports();
    const reused = { consume: p.consume };
    p.reserveQuota.mockResolvedValue(reused);
    const read = makeJumiaHistoryCatalogReader(binding(), p);

    expect(await read(request().input)).toMatchObject({ kind: 'page' });
    expect(await read(request().input)).toEqual(unavailable);
    expect(p.reserveQuota).toHaveBeenCalledTimes(2);
    expect(p.consume).toHaveBeenCalledTimes(1);
    expect(p.sendOnce).toHaveBeenCalledTimes(1);
  });

  it('rejects a quota receipt replayed after a stale acknowledgement was held', async () => {
    vi.useFakeTimers();
    try {
      const p = ports();
      const stale = { consume: p.consume };
      p.reserveQuota.mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 250);
        return stale;
      });
      p.reserveQuota.mockResolvedValueOnce(stale);
      const read = makeJumiaHistoryCatalogReader(binding(), p);

      expect(await read(request().input)).toEqual(unavailable);
      expect(await read(request().input)).toEqual(unavailable);
      expect(p.reserveQuota).toHaveBeenCalledTimes(2);
      expect(p.consume).not.toHaveBeenCalled();
      expect(p.sendOnce).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('times out a pending quota reservation without a GET, even if it later grants', async () => {
    vi.useFakeTimers();
    try {
      const p = ports();
      const entered = Promise.withResolvers<void>();
      const late = Promise.withResolvers<{ consume: () => boolean }>();
      p.reserveQuota.mockImplementation(() => {
        entered.resolve();
        return late.promise;
      });
      const { input } = request();
      const reading = makeJumiaHistoryCatalogReader(binding(), p)(input);
      await entered.promise;
      await vi.advanceTimersByTimeAsync(251);
      expect(await reading).toEqual(unavailable);
      expect(p.reserveQuota.mock.calls[0]?.[1].signal.aborted).toBe(true);
      late.resolve({ consume: p.consume });
      await late.promise;
      expect(p.consume).not.toHaveBeenCalled();
      expect(input.admitGet).not.toHaveBeenCalled();
      expect(p.sendOnce).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    'deadline',
    'quota handoff',
    'credential expiration',
  ] as const)('rechecks %s after a slow quota acknowledgement even before a timer fires', async (fence) => {
    vi.useFakeTimers();
    try {
      const p = ports();
      const { input } = request();
      if (fence === 'credential expiration') {
        p.readCredential.mockResolvedValue({
          ...credential(),
          expiresAt: Date.now() + 50,
        });
      } else if (fence === 'deadline') {
        input.deadline = Date.now() + 50;
      }
      p.reserveQuota.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + (fence === 'quota handoff' ? 250 : 50));
        return { consume: p.consume };
      });

      expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual(
        unavailable
      );
      expect(p.reserveQuota).toHaveBeenCalledTimes(1);
      expect(p.consume).not.toHaveBeenCalled();
      expect(input.admitGet).not.toHaveBeenCalled();
      expect(p.sendOnce).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
