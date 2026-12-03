import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claim,
  id,
  lastPage,
  legacyEnvelope,
  merchantId,
  metadata,
  origin,
  other,
  projection,
  request,
  secrets,
  setup,
  ticket,
  wall,
} from './jumia-preflight-credential-preparation.test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(wall);
});
afterEach(() => void vi.useRealTimers());

describe('exact preflight credential preparation', () => {
  it('reads the entire proof ticket and exposes just a one-use fixed observation', async () => {
    const s = setup();
    const prepared = await s.prepareObservation(ticket, s.budget);
    expect(s.readObservation).toHaveBeenCalledExactlyOnceWith(
      ticket,
      expect.objectContaining({ deadline: 30_000 })
    );
    expect(s.readClaim).not.toHaveBeenCalled();
    expect(s.send).not.toHaveBeenCalled();
    expect(prepared && Object.keys(prepared).sort()).toEqual([
      'getAdmissionBudget',
      'grantRevision',
      'observationId',
      'observe',
    ]);
    expect(prepared?.observationId).toBe(id);
    expect(prepared?.grantRevision).toBe('9007199254740993');
    const pending = prepared?.observe(s.budget, s.admit);
    expect(s.send).toHaveBeenCalledExactlyOnceWith(`${origin}/shops`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
      headers: {
        Authorization: 'Bearer synthetic.access-token',
        Accept: 'application/json',
      },
    });
    expect(s.admit.mock.invocationCallOrder[0]).toBeLessThan(
      s.send.mock.invocationCallOrder[0] ?? 0
    );
    await expect(pending).resolves.toBe(true);
    await expect(prepared?.observe(s.budget, s.admit)).resolves.toBe(false);
    expect(s.send).toHaveBeenCalledOnce();
  });

  it('reads the exact full page claim with epoch and bigint revision before sealing the intended cursor', async () => {
    const s = setup();
    const prepared = await s.preparePage(request, s.budget, claim, metadata);
    expect(s.readClaim).toHaveBeenCalledExactlyOnceWith(
      claim,
      metadata,
      expect.objectContaining({ deadline: 10_000 })
    );
    expect(s.readObservation).not.toHaveBeenCalled();
    expect(s.send).not.toHaveBeenCalled();
    if (prepared.kind !== 'prepared') throw new Error('page unavailable');
    expect(Object.keys(prepared).sort()).toEqual([
      'getAdmissionBudget',
      'kind',
      'request',
      'send',
    ]);
    expect(prepared.request).toEqual(request);
    const pending = prepared.send(s.admit);
    expect(s.send).toHaveBeenCalledExactlyOnceWith(
      `${origin}/catalog/products?shopId=Shop-42&sellerSku=SKU%2F+%2B42&token=cursor%2B%2F`,
      {
        method: 'GET',
        cache: 'no-store',
        redirect: 'manual',
        signal: expect.any(AbortSignal),
        headers: {
          Authorization: 'Bearer synthetic.access-token',
          Accept: 'application/json',
        },
      }
    );
    await expect(pending).resolves.toEqual({ kind: 'success', body: lastPage });
    await expect(prepared.send(s.admit)).resolves.toMatchObject({
      phase: 'not-sent',
      reason: 'used',
    });
    expect(s.admit).toHaveBeenCalledOnce();
  });

  it.each([
    'merchantId',
    'integrationId',
    'authorizationId',
    'environment',
    'shopId',
    'businessClientCode',
    'sellerSku',
    'cursor',
  ] as const)('rejects a page request with mismatched %s before reading an envelope', async (field) => {
    const s = setup();
    const changed = {
      ...request,
      [field]: field === 'environment' ? 'production' : other,
    };
    await expect(
      s.preparePage(changed, s.budget, claim, metadata)
    ).resolves.toEqual({ kind: 'not-prepared' });
    expect(s.readClaim).not.toHaveBeenCalled();
  });

  it.each([
    ['none', (): null => null],
    ['another merchant', () => ({ ...projection(), merchantId: other })],
    ['another merchant AAD', () => projection(other)],
    ['another client AAD', () => projection(merchantId, 'a'.repeat(64))],
    [
      'access token with trailing newline',
      () => projection(merchantId, undefined, 'synthetic.token\n'),
    ],
    [
      'legacy authenticated but unbound',
      () => ({ ...projection(), credentialCiphertext: legacyEnvelope() }),
    ],
    [
      'expanded projection',
      () => ({ ...projection(), other: secrets.refreshToken }),
    ],
    [
      'expired',
      () => ({
        ...projection(),
        tokenExpiresAt: '2030-01-01T00:00:00.000999+00:00',
      }),
    ],
    [
      'not a SQL timestamp',
      () => ({ ...projection(), tokenExpiresAt: '2030-02-30T00:00:00+00:00' }),
    ],
  ] as const)('seals neither operation for an invalid projection (%s)', async (_case, reply) => {
    const s = setup(reply());
    await expect(s.prepareObservation(ticket, s.budget)).resolves.toBeNull();
    await expect(
      s.preparePage(request, s.budget, claim, metadata)
    ).resolves.toEqual({ kind: 'not-prepared' });
    expect(s.send).not.toHaveBeenCalled();
  });

  it('rejects a SQL expiry that drifts even within the same millisecond', async () => {
    const s = setup({
      ...projection(),
      tokenExpiresAt: '2030-01-01T00:00:10.000002+00:00',
    });
    await expect(
      s.preparePage(request, s.budget, claim, metadata)
    ).resolves.toEqual({ kind: 'not-prepared' });
    expect(s.getEncryptionKey).not.toHaveBeenCalled();
  });

  it('fails closed on exceptions from the reader and crypto key source', async () => {
    const s = setup();
    s.readObservation.mockRejectedValueOnce(
      new Error('synthetic credential error')
    );
    s.getEncryptionKey.mockImplementationOnce(() => {
      throw new Error('synthetic key error');
    });
    await expect(s.prepareObservation(ticket, s.budget)).resolves.toBeNull();
    await expect(s.prepareObservation(ticket, s.budget)).resolves.toBeNull();
    expect(s.send).not.toHaveBeenCalled();
  });

  it('rejects an expired claim result instead of extending the lease while reading', async () => {
    const s = setup();
    s.readClaim.mockImplementationOnce(async (_claim, _scope, fence) => {
      vi.setSystemTime(wall + 10_000);
      expect(fence.isCurrent()).toBe(false);
      return projection();
    });
    await expect(
      s.preparePage(request, s.budget, claim, metadata)
    ).resolves.toEqual({ kind: 'not-prepared' });
    expect(s.getEncryptionKey).not.toHaveBeenCalled();
  });

  it('will not consume quota from a ticket opened even just after the clock sample', async () => {
    const s = setup();
    await expect(
      s.prepareObservation(
        {
          ...ticket,
          openedAt: '2030-01-01T00:00:00.000001+00:00',
          expiresAt: '2030-01-01T00:00:30.000001+00:00',
        },
        s.budget
      )
    ).resolves.toBeNull();
    expect(s.readObservation).not.toHaveBeenCalled();
  });

  it('does not send a page if quota admission itself crosses token expiry on the wall clock', async () => {
    const s = setup();
    const prepared = await s.preparePage(request, s.budget, claim, metadata);
    if (prepared.kind !== 'prepared') throw new Error('page unavailable');
    await expect(
      prepared.send(() => {
        vi.setSystemTime(wall + 10_000);
        return true;
      })
    ).resolves.toMatchObject({ phase: 'not-sent', reason: 'deadline' });
    expect(s.send).not.toHaveBeenCalled();
  });

  it('enforces a monotonic token cutoff even when the wall clock does not advance', async () => {
    const s = setup();
    const prepared = await s.prepareObservation(ticket, s.budget);
    vi.spyOn(performance, 'now').mockReturnValue(10_000);
    await expect(prepared?.observe(s.budget, s.admit)).resolves.toBe(false);
    expect(s.admit).not.toHaveBeenCalled();
    expect(s.send).not.toHaveBeenCalled();
  });

  it('closes an attempted page at expiry even if send ignores cancellation', async () => {
    const s = setup();
    const stalled = Promise.withResolvers<Response>();
    s.send.mockReturnValueOnce(stalled.promise);
    const prepared = await s.preparePage(request, s.budget, claim, metadata);
    if (prepared.kind !== 'prepared') throw new Error('page unavailable');
    const pending = prepared.send(s.admit);
    const signal = s.send.mock.calls[0]?.[1].signal;
    expect(signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toMatchObject({
      phase: 'attempted',
      reason: 'deadline',
    });
    expect(signal?.aborted).toBe(true);
    stalled.resolve(Response.json(lastPage));
  });

  it('refuses abort, clock rollback, and a later rejected proof fence before admission', async () => {
    const aborted = setup();
    const page = await aborted.preparePage(
      request,
      aborted.budget,
      claim,
      metadata
    );
    if (page.kind !== 'prepared') throw new Error('page unavailable');
    aborted.controller.abort();
    await expect(page.send(aborted.admit)).resolves.toMatchObject({
      phase: 'not-sent',
      reason: 'deadline',
    });
    expect(aborted.admit).not.toHaveBeenCalled();

    const rolledBack = setup();
    const observation = await rolledBack.prepareObservation(
      ticket,
      rolledBack.budget
    );
    vi.setSystemTime(wall - 1);
    await expect(
      observation?.observe(rolledBack.budget, rolledBack.admit)
    ).resolves.toBe(false);
    expect(rolledBack.admit).not.toHaveBeenCalled();

    vi.setSystemTime(wall);
    const fenced = setup();
    const prepared = await fenced.prepareObservation(ticket, fenced.budget);
    fenced.budget.isCurrent.mockReturnValue(false);
    await expect(prepared?.observe(fenced.budget, fenced.admit)).resolves.toBe(
      false
    );
    expect(fenced.admit).not.toHaveBeenCalled();
  });
});
