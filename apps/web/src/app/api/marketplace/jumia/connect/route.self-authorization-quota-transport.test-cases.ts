import { expect, it, vi } from 'vitest';
import type { SelfAuthorizationQuotaFixture } from './route.self-authorization-quota.test-fixture';

export function registerTransportQuotaCases({
  f,
  origin,
  clientId,
  replacement,
  discovery,
  selection,
  post,
  payload,
}: SelfAuthorizationQuotaFixture) {
  it.each([
    'discovery',
    'selection',
  ])('returns the persisted recovery ID on %s admission denial', async (mode) => {
    f.reserve.mockResolvedValue(null);
    const response = await post(mode === 'discovery' ? discovery : selection);
    expect(response.status).toBe(503);
    if (mode === 'discovery')
      expect(await response.json()).toMatchObject({
        discoveryId: replacement,
        retryable: true,
      });
    else {
      expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
      expect(f.release).not.toHaveBeenCalled();
    }
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });

  it.each([
    401, 421, 429, 307,
  ])('does not replay a %i shops response', async (status) => {
    const original = f.send.getMockImplementation();
    f.send.mockImplementation(async (...args) =>
      args[0] === `${origin}/shops`
        ? payload(args[0], {}, status)
        : original?.(...args)
    );
    expect((await post(discovery)).ok).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it.each([
    'environment',
    'unauthorized',
    'csrf',
    'permission',
    'entitlement',
    'claim',
    'client-mismatch',
  ])('fails closed before exchanging or reserving on invalid %s', async (reason) => {
    if (reason === 'environment') vi.stubEnv('JUMIA_ENVIRONMENT', undefined);
    if (reason === 'unauthorized')
      f.getUser.mockResolvedValue({ data: { user: null }, error: null });
    if (reason === 'csrf') f.csrf.mockResolvedValue({ valid: false });
    if (reason === 'permission') f.manage.mockReturnValue(false);
    if (reason === 'entitlement')
      f.feature.mockResolvedValue({ allowed: false });
    if (reason === 'claim') f.claim.mockResolvedValue(null);
    if (reason === 'client-mismatch')
      f.decrypt.mockReturnValue({ clientId: 'wrong', refreshToken: 'wrong' });
    expect((await post(selection)).ok).toBe(false);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('does not request quota if credential recovery fails', async () => {
    f.preserve.mockRejectedValue(new Error('synthetic persistence failure'));
    expect((await post(discovery)).ok).toBe(false);
    expect(f.persist).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it.each([
    'malformed',
    'lost-ack',
    'persistence',
    'recovery',
  ])('burns a resumed discovery before token dispatch and never reoffers the used ID on %s', async (failure) => {
    const resume = {
      operation: 'discover',
      discoveryId: selection.discoveryId,
    };
    if (failure === 'malformed')
      f.send.mockResolvedValue(payload(`${origin}/token`, {}));
    if (failure === 'lost-ack') f.send.mockRejectedValue(new Error('lost ack'));
    if (failure === 'persistence')
      f.persist.mockRejectedValue(new Error('unknown save'));
    if (failure === 'recovery')
      f.createRecovery.mockRejectedValue(new Error('unknown recovery'));
    const response = await post(resume);
    expect(response.ok).toBe(false);
    const body = await response.json();
    expect(body.discoveryId).toBeUndefined();
    expect(body.retryable).not.toBe(true);
    expect(f.burn).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      discoveryId: selection.discoveryId,
      claimToken: 'claim',
      merchantId: 'scoped-merchant',
      clientKeyHash: expect.any(String),
    });
    expect(f.burn.mock.invocationCallOrder[0]).toBeLessThan(
      f.send.mock.invocationCallOrder[0]
    );
    expect(f.release).not.toHaveBeenCalled();
    expect((await post(resume)).status).toBe(409);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
  it.each([
    'mismatched discovery',
    'mismatched grant',
    'matched grant',
  ])('does not replace selected discovery credentials via a temporary grant lease: %s', async (reason) => {
    if (reason === 'mismatched discovery')
      f.decrypt.mockReturnValue({
        clientId: 'different',
        refreshToken: 'different',
      });
    f.claimLease.mockResolvedValue({
      credentials: {
        clientId: reason === 'mismatched grant' ? 'different' : clientId,
        refreshToken: 'lease-winner',
      },
      authorizationId: 'auth',
      authorizationRotationVersion: 3,
      leaseToken: 'lease',
    });
    const response = await post(selection);
    expect(response.status).toBe(reason === 'matched grant' ? 503 : 409);
    expect(f.burn).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledOnce();
    if (reason === 'mismatched discovery')
      expect(f.claimLease).not.toHaveBeenCalled();
    else expect(f.releaseLease).toHaveBeenCalledOnce();
  });
  it('will not exchange if consuming a claimed discovery is ambiguous', async () => {
    f.burn.mockRejectedValue(new Error('unknown consume receipt'));
    const response = await post({
      operation: 'discover',
      discoveryId: selection.discoveryId,
    });
    expect(response.ok).toBe(false);
    expect(await response.json()).not.toHaveProperty('discoveryId');
    expect(f.send).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
  });
  it('finishes rotation recovery after a browser abort during token exchange but does not discover shops', async () => {
    const controller = new AbortController();
    const original = f.send.getMockImplementation();
    // biome-ignore lint/suspicious/useAwait: Preserve the original transport mock's async behavior.
    f.send.mockImplementation(async (...args) => {
      controller.abort();
      expect(args[1].signal.aborted).toBe(false);
      return original?.(...args);
    });
    const response = await post(discovery, controller.signal);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      discoveryId: replacement,
      retryable: true,
    });
    expect(f.persist).toHaveBeenCalledOnce();
    expect(f.preserve).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
  it('does not replay an ambiguous token response or ask for GOP quota', async () => {
    f.send.mockResolvedValue(payload(`${origin}/token`, {}, 421));
    const response = await post(discovery);
    // Do not echo 421: HTTP clients are allowed to replay the connect POST.
    expect(response.status).toBe(502);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('does not use a token that expired during recovery even if the wall clock rolled back', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date'] });
    f.preserve.mockImplementation(async () => {
      const wall = Date.now();
      await vi.advanceTimersByTimeAsync(3_600_001);
      vi.setSystemTime(wall);
      return replacement;
    });
    const response = await post(discovery);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      discoveryId: replacement,
      retryable: true,
    });
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
}
