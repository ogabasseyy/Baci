import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type JumiaOperationalShopCredential,
  readJumiaOperationalShops,
} from './web-operational-shops-transport';
import {
  familyId,
  gh,
  leaseId,
  ng,
  oauth,
  otherShop,
  productionUrl,
  response,
  selfAuthorization,
  setup,
  shop,
  shopId,
  stagingUrl,
} from './web-operational-shops-transport.test-helpers';

vi.mock('@/env', () => ({}));

afterEach(() => {
  vi.useRealTimers();
});

describe('fixed metered Jumia operational shop evidence', () => {
  it('dispatches one exact GET after charging quota and freezes scoped Self Authorization evidence', async () => {
    const { input, ports, consume, isCurrent } = setup();
    ports.send.mockImplementationOnce(async (url, init) => {
      expect(consume).toHaveBeenCalledTimes(1);
      expect(url).toBe(stagingUrl);
      expect(init).toMatchObject({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
      });
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).get('authorization')).toBe(
        'Bearer synthetic-shop-credential'
      );
      expect(new Headers(init.headers).get('accept')).toBe('application/json');
      expect(init.signal).toBe(ports.reserve.mock.calls[0]?.[0]?.signal);
      return response([shop(shopId, ng), shop(otherShop)], {
        headers: { 'Content-Type': 'Application/JSON; charset=utf-8' },
      });
    });
    const evidence = await readJumiaOperationalShops(input, ports);
    expect(ports.reserve).toHaveBeenCalledTimes(1);
    expect(ports.send).toHaveBeenCalledTimes(1);
    expect(isCurrent).toHaveBeenCalledWith({
      purpose: 'operational-shops',
      leaseId,
      scope: selfAuthorization,
      expiresAt: input.permission.expiresAt,
    });
    expect(evidence).toEqual({
      leaseId,
      scope: selfAuthorization,
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: { marketplaceKey: 'jumia-ng', countryCode: 'NG' },
      observedAt: expect.any(Number),
      expiresAt: Math.min(
        input.permission.expiresAt,
        input.credential.tokenExpiresAt
      ),
    });
    for (const value of [
      evidence,
      evidence?.scope,
      evidence?.orderCountries,
      evidence?.stockMarketplace,
    ]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
  });

  it('derives only the selected OAuth shop’s active order countries and does not guess a stock market', async () => {
    const { input, ports } = setup(oauth);
    ports.send.mockResolvedValueOnce(
      response(
        { shops: [shop(otherShop, ng), shop(shopId, ng, gh)] },
        {},
        productionUrl
      )
    );
    expect(await readJumiaOperationalShops(input, ports)).toMatchObject({
      leaseId,
      scope: oauth,
      shopId,
      orderCountries: ['GH', 'NG'],
      stockMarketplace: null,
    });
    expect(ports.send.mock.calls[0]?.[0]).toBe(productionUrl);
  });

  it.each([
    { environment: 'production' },
    { merchantId: otherShop },
    { integrationId: otherShop },
    { shopId: otherShop },
    { authorizationId: otherShop },
    { grantRevision: '9007199254740992' },
    { countryCode: 'GH' },
    { marketplaceKey: 'jumia-gh' },
    { familyId },
  ])('does not meter a mismatched credential scope %o', async (delta) => {
    const { input, ports } = setup();
    const credential = {
      ...input.credential,
      scope: { ...selfAuthorization, ...delta },
    } as JumiaOperationalShopCredential;
    expect(
      await readJumiaOperationalShops({ ...input, credential }, ports)
    ).toBeNull();
    expect(ports.reserve).not.toHaveBeenCalled();
    expect(ports.send).not.toHaveBeenCalled();
  });

  it('does not meter a different canonical OAuth family', async () => {
    const { input, ports } = setup(oauth);
    const credential = {
      ...input.credential,
      scope: { ...oauth, familyId: otherShop },
    };
    expect(
      await readJumiaOperationalShops({ ...input, credential }, ports)
    ).toBeNull();
    expect(ports.reserve).not.toHaveBeenCalled();
  });

  it.each([
    [401, {}],
    [206, {}],
    [201, {}],
    [200, { 'Content-Range': 'bytes 0-5/50' }],
    [200, { 'Content-Length': '1048577' }],
    [200, { 'Content-Type': 'text/html' }],
    [200, { 'Content-Type': 'text/plain' }],
  ] as const)('holds invalid HTTP evidence without another quota or wire attempt: %s %o', async (status, headers) => {
    const { input, ports, consume } = setup();
    ports.send.mockResolvedValueOnce(
      response([shop(shopId, ng)], { status, headers })
    );
    expect(await readJumiaOperationalShops(input, ports)).toBeNull();
    expect(ports.reserve).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(ports.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { value: [shop(otherShop, ng)] },
    { value: { shops: [shop(shopId, ng)], nextToken: 'unread' } },
    { value: [shop(shopId, ng, { ...ng, code: 'other-ng' })] },
    { value: [shop(shopId, { ...ng, status: 'NEW_STATUS' })] },
  ])('holds unknown, ambiguous, or incomplete shop evidence %#', async ({
    value,
  }) => {
    const { input, ports } = setup();
    ports.send.mockResolvedValueOnce(response(value));
    expect(await readJumiaOperationalShops(input, ports)).toBeNull();
  });

  it.each([
    {
      field: 'wrapper shops',
      raw: `{"shops":${JSON.stringify([shop(otherShop, ng)])},"shops":${JSON.stringify([shop(shopId, ng)])}}`,
    },
    {
      field: 'selected shop id',
      raw: JSON.stringify([shop(shopId, ng)]).replace(
        `"id":"${shopId}"`,
        `"id":"${otherShop}","id":"${shopId}"`
      ),
    },
    {
      field: 'selected client status',
      raw: JSON.stringify([shop(shopId, ng)]).replace(
        '"status":"ACTIVE"',
        '"status":"INACTIVE","status":"ACTIVE"'
      ),
    },
    {
      field: 'escaped-equivalent selected client code',
      raw: JSON.stringify([shop(shopId, ng)]).replace(
        '"code":"jumia-ng"',
        String.raw`"code":"different-market","c\u006fde":"jumia-ng"`
      ),
    },
  ])('does not project a last-wins $field from wire JSON', async ({ raw }) => {
    const { input, ports, consume } = setup();
    ports.send.mockResolvedValueOnce(
      Object.defineProperty(
        new Response(raw, { headers: { 'content-type': 'application/json' } }),
        'url',
        { value: stagingUrl }
      )
    );
    expect(await readJumiaOperationalShops(input, ports)).toBeNull();
    expect(consume).toHaveBeenCalledTimes(1);
    expect(ports.send).toHaveBeenCalledTimes(1);
  });

  it('never accepts a reply from a different URL or authenticated scope revoked during quota reservation', async () => {
    const wrong = setup();
    wrong.ports.send.mockResolvedValueOnce(
      response([shop(shopId, ng)], {}, productionUrl)
    );
    expect(
      await readJumiaOperationalShops(wrong.input, wrong.ports)
    ).toBeNull();
    const revoked = setup();
    revoked.ports.reserve.mockImplementationOnce(async (options) => {
      revoked.isCurrent.mockReturnValue(false);
      expect(options?.isCurrent?.()).toBe(false);
      return { consume: revoked.consume };
    });
    expect(
      await readJumiaOperationalShops(revoked.input, revoked.ports)
    ).toBeNull();
    expect(revoked.consume).not.toHaveBeenCalled();
    expect(revoked.ports.send).not.toHaveBeenCalled();
  });

  it('does not start the wire if the final permission check synchronously cancels the lease', async () => {
    const { controller, input, ports, isCurrent, consume } = setup();
    let consumed = false;
    consume.mockImplementation(() => {
      consumed = true;
      return true;
    });
    isCurrent.mockImplementation(() => {
      if (consumed) controller.abort();
      return true;
    });
    expect(await readJumiaOperationalShops(input, ports)).toBeNull();
    expect(consume).toHaveBeenCalledTimes(1);
    expect(ports.send).not.toHaveBeenCalled();
  });

  it('ends at the credential deadline even if the reserved wire never settles', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
    });
    const { input, ports } = setup();
    const credential = { ...input.credential, tokenExpiresAt: Date.now() + 50 };
    ports.send.mockImplementationOnce(() => new Promise(() => {}));
    const result = readJumiaOperationalShops({ ...input, credential }, ports);
    await vi.advanceTimersByTimeAsync(51);
    expect(await result).toBeNull();
    expect(ports.send).toHaveBeenCalledTimes(1);
    expect(ports.send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
