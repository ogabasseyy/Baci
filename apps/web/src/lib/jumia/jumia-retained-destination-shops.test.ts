import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getJumiaRetainedDestinationShops,
  type RetainedDestinationShopsOptions,
} from './jumia-retained-destination-shops';

vi.mock('@/env', () => ({ getJumiaEnvironment: () => 'staging' }));
const { attemptBoundary } = vi.hoisted(() => ({
  attemptBoundary:
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: attemptBoundary,
}));

const connection = {
  integrationId: 'integration-1',
  merchantId: 'merchant-1',
  shopId: 'shop-1',
  countryCode: 'NG',
  marketplaceKey: 'jumia-ng',
  environment: 'staging' as const,
};
const token = 'synthetic-access-token';
const tokenExpiry = () => Date.now() + 60_000;
const shop = {
  id: 'shop-1',
  name: 'Shop',
  email: 'shop@example.test',
  businessClients: [
    {
      name: 'Nigeria',
      code: 'jumia-ng',
      countryCode: 'NG',
      status: 'active',
      shortCode: 'NG',
    },
  ],
};

function ports(overrides?: Partial<RetainedDestinationShopsOptions>) {
  return {
    environment: 'staging' as const,
    signal: new AbortController().signal,
    reserveVendorSlot: vi.fn(async () => ({ consume: () => true })),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('fixed retained destination shop attempt', () => {
  it('rejects a well-formed but oversized shops reply with no partial payload', async () => {
    attemptBoundary.mockResolvedValueOnce(
      Response.json({
        shops: [shop],
        extra: 'x'.repeat(1_048_576),
      })
    );

    await expect(
      getJumiaRetainedDestinationShops(
        connection,
        token,
        tokenExpiry(),
        ports()
      )
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'malformed' });
    expect(attemptBoundary).toHaveBeenCalledTimes(1);
  });

  it.each([
    202, 204,
  ])('treats HTTP %i as an attempted malformed shops response', async (status) => {
    const response =
      status === 202
        ? Response.json({ shops: [shop] }, { status })
        : new Response(null, { status });
    attemptBoundary.mockResolvedValueOnce(response);
    const options = ports();

    await expect(
      getJumiaRetainedDestinationShops(
        connection,
        token,
        tokenExpiry(),
        options
      )
    ).rejects.toMatchObject({
      status: 502,
      phase: 'attempted',
      reason: 'malformed',
    });
    expect(options.reserveVendorSlot).toHaveBeenCalledTimes(1);
    expect(attemptBoundary).toHaveBeenCalledTimes(1);
  });

  it('remaps a malformed vendor payload to a safe typed error', async () => {
    attemptBoundary.mockResolvedValueOnce(
      Response.json({ shops: [{ secret: 'synthetic-private-vendor-body' }] })
    );

    await expect(
      getJumiaRetainedDestinationShops(
        connection,
        token,
        tokenExpiry(),
        ports()
      )
    ).rejects.toMatchObject({
      name: 'JumiaRetainedTransportError',
      phase: 'attempted',
      reason: 'malformed',
      message:
        'Jumia API Error (502): Retained Jumia request attempted: malformed',
      details: undefined,
    });
    expect(attemptBoundary).toHaveBeenCalledTimes(1);
  });

  it('never reserves a mismatched trusted environment or an unsafe bearer', async () => {
    const mismatch = ports({ environment: 'production' });
    await expect(
      getJumiaRetainedDestinationShops(
        connection,
        token,
        tokenExpiry(),
        mismatch
      )
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'binding' });
    expect(mismatch.reserveVendorSlot).not.toHaveBeenCalled();

    const matching = ports();
    await expect(
      getJumiaRetainedDestinationShops(
        connection,
        'unsafe\nheader',
        tokenExpiry(),
        matching
      )
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'credential' });
    expect(matching.reserveVendorSlot).not.toHaveBeenCalled();
    expect(attemptBoundary).not.toHaveBeenCalled();
  });

  it('does not dispatch if the token expires synchronously during permit consumption', async () => {
    const expiresAt = tokenExpiry();
    const consume = vi.fn(() => {
      vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
      return true;
    });
    const options = ports({ reserveVendorSlot: async () => ({ consume }) });

    await expect(
      getJumiaRetainedDestinationShops(connection, token, expiresAt, options)
    ).rejects.toMatchObject({ phase: 'not-sent' });
    expect(consume).toHaveBeenCalledTimes(1);
    expect(attemptBoundary).not.toHaveBeenCalled();
  });

  it('cancels promptly and discards a late response from a transport that ignored the signal', async () => {
    const controller = new AbortController();
    const sent = Promise.withResolvers<void>();
    const late = Promise.withResolvers<Response>();
    const bodyCancelled = Promise.withResolvers<void>();
    attemptBoundary.mockImplementationOnce(() => {
      sent.resolve();
      return late.promise;
    });
    const attempt = getJumiaRetainedDestinationShops(
      connection,
      token,
      tokenExpiry(),
      ports({ signal: controller.signal })
    );

    await sent.promise;
    controller.abort();
    await expect(attempt).rejects.toMatchObject({
      phase: 'attempted',
      reason: 'cancelled',
    });
    late.resolve(
      new Response(
        new ReadableStream({ cancel: () => bodyCancelled.resolve() })
      )
    );
    await bodyCancelled.promise;
    expect(attemptBoundary).toHaveBeenCalledTimes(1);
  });
});
