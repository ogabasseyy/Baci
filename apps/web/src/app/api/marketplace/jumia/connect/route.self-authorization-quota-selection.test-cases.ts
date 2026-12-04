import { expect, it, vi } from 'vitest';
import type { SelfAuthorizationQuotaFixture } from './route.self-authorization-quota.test-fixture';

export function registerSelectionQuotaCases({
  f,
  origin,
  replacement,
  selection,
  post,
  includeRemainingShop,
  partialSelectionReceipt,
}: SelfAuthorizationQuotaFixture) {
  it('returns only the fresh selection ID after confirmed rotation', async () => {
    f.reserve.mockResolvedValue(null);
    const response = await post(selection);
    expect(response.status).toBe(503);
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(f.burn).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
  });
  it('consumes the fresh recovery record only after a complete selection was saved', async () => {
    f.burn.mockResolvedValue('sealed');
    f.claim.mockImplementation(async (_db, { discoveryId }) => ({
      claimToken: discoveryId === replacement ? 'replacement-claim' : 'claim',
      credentialCiphertext: 'sealed',
    }));
    f.selectRpc.mockResolvedValue({
      data: [
        {
          shop_id: 'real-shop',
          integration_id: 'integration',
          authorization_id: 'auth',
          inserted: true,
        },
      ],
      error: null,
    });
    const response = await post(selection);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    expect(f.selectRpc).toHaveBeenCalledOnce();
    expect(
      f.burn.mock.calls.map(([, row]) => [row.discoveryId, row.claimToken])
    ).toEqual([
      [selection.discoveryId, 'claim'],
      [replacement, 'replacement-claim'],
    ]);
    expect(f.selectRpc.mock.invocationCallOrder[0]).toBeLessThan(
      f.burn.mock.invocationCallOrder[1]
    );
  });
  it('reports a saved subset without offering a retry blocked by the new active grant', async () => {
    const { claimJumiaResumedAuthorization } = await vi.importActual<
      typeof import('./claim-jumia-resumed-authorization')
    >('./claim-jumia-resumed-authorization');
    f.claimLease.mockImplementation(claimJumiaResumedAuthorization);
    let activeGrantHash: string | undefined;
    // biome-ignore lint/suspicious/useAwait: Preserve the original RPC mock's fulfilled or rejected promise.
    f.selectRpc.mockImplementation(async (name, args) => {
      if (name === 'find_jumia_authorization_metadata')
        return {
          data:
            args.p_client_key_hash === activeGrantHash
              ? [
                  {
                    id: 'auth',
                    rotation_version: 1,
                    token_expires_at: '2026-12-03T12:00:00Z',
                    refresh_token_expires_at: '2026-12-04T12:00:00Z',
                  },
                ]
              : [],
          error: null,
        };
      if (name === 'persist_jumia_self_authorization_ordered') {
        expect(args).toMatchObject({
          p_merchant_id: 'scoped-merchant',
          p_shop_ids: ['real-shop'],
        });
        activeGrantHash = args.p_client_key_hash;
        return {
          data: [
            {
              shop_id: 'real-shop',
              integration_id: 'integration',
              authorization_id: 'auth',
              inserted: true,
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });
    f.burn.mockResolvedValue('sealed');
    f.claim.mockImplementation(async (_db, { discoveryId }) => ({
      claimToken: discoveryId === replacement ? 'replacement-claim' : 'claim',
      credentialCiphertext: 'sealed',
    }));
    includeRemainingShop();

    const response = await post(selection);
    const blocked = await post({
      discoveryId: replacement,
      selectedShopIds: ['remaining-shop'],
    });

    const metadataScope = {
      p_merchant_id: 'scoped-merchant',
      p_client_key_hash: activeGrantHash,
    };
    expect(f.selectRpc.mock.calls).toEqual([
      ['find_jumia_authorization_metadata', metadataScope],
      [
        'persist_jumia_self_authorization_ordered',
        expect.objectContaining(metadataScope),
      ],
      ['find_jumia_authorization_metadata', metadataScope],
      ['find_jumia_authorization_metadata', metadataScope],
    ]);
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toEqual({
      error: expect.stringContaining(
        'Stored Jumia authorization refresh is unavailable'
      ),
    });
    expect(f.createRecovery).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        merchantId: 'scoped-merchant',
        clientKeyHash: activeGrantHash,
        credentialCiphertext: 'sealed-rotation',
      }
    );
    expect(f.burn).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      discoveryId: selection.discoveryId,
      claimToken: 'claim',
      merchantId: 'scoped-merchant',
      clientKeyHash: activeGrantHash,
    });
    expect(f.release).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        discoveryId: replacement,
        claimToken: 'replacement-claim',
        merchantId: 'scoped-merchant',
      })
    );
    expect(f.send.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      [`${origin}/token`, 'POST'],
      [`${origin}/shops`, 'GET'],
    ]);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.consume).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      connected: [{ id: 'real-shop' }],
      alreadyConnected: [],
      retryable: false,
      error: expect.stringMatching(/remaining shops/i),
    });
  });
  it.each([
    ['an OAuth mapping', null],
    [
      'a different-client mapping and an orphan grant ID',
      'orphan-authorization',
    ],
  ])('keeps a resumable partial receipt when the write reports %s but metadata shows no active grant', async (_mapping, authorizationId) => {
    includeRemainingShop();
    f.selectRpc.mockImplementation(async (name) =>
      name === 'find_jumia_authorization_metadata'
        ? { data: [], error: null }
        : partialSelectionReceipt(authorizationId)
    );

    const response = await post(selection);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(await response.json()).toMatchObject({
      connected: [],
      alreadyConnected: [{ id: 'real-shop' }],
    });
    expect(f.selectRpc.mock.calls.map(([name]) => name)).toEqual([
      'persist_jumia_self_authorization_ordered',
      'find_jumia_authorization_metadata',
    ]);
    expect(f.burn).toHaveBeenCalledOnce();
  });
  it.each([
    {
      label: 'read failure',
      data: null,
      error: { message: 'synthetic RPC failure' },
    },
    { label: 'malformed data', data: [{ id: 'unverified' }], error: null },
  ])('withholds the resume handle when saved-selection eligibility is unconfirmed: $label', async ({
    data,
    error,
  }) => {
    includeRemainingShop();
    f.selectRpc.mockImplementation(async (name) =>
      name === 'find_jumia_authorization_metadata'
        ? { data, error }
        : partialSelectionReceipt('auth', true)
    );

    const response = await post(selection);

    expect(response.status).toBe(503);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    const body = await response.json();
    expect(body).toMatchObject({
      connected: [{ id: 'real-shop' }],
      retryable: false,
      error: expect.stringMatching(/could not confirm/i),
    });
    expect(body.error).not.toContain('stored authorization');
    expect(f.createRecovery).toHaveBeenCalledOnce();
    expect(f.burn).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('preserves legacy partial selection without a new eligibility read', async () => {
    f.retained = false;
    includeRemainingShop();
    const send = f.send.getMockImplementation();
    f.legacy.mockImplementation((url: string) =>
      send?.(url.replace('https://vendor-api.jumia.com', origin))
    );
    f.selectRpc.mockResolvedValue(partialSelectionReceipt('auth', true));

    const response = await post(selection);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(f.selectRpc).toHaveBeenCalledExactlyOnceWith(
      'persist_jumia_self_authorization_ordered',
      expect.anything()
    );
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.burn).not.toHaveBeenCalled();
    expect(f.legacy).toHaveBeenCalledTimes(2);
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it('returns the fresh recovery receipt if selection persistence has no acknowledgment', async () => {
    f.selectRpc.mockRejectedValue(new Error('unknown mapping outcome'));
    const response = await post(selection);
    expect(response.ok).toBe(false);
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(f.release).not.toHaveBeenCalled();
    expect(f.burn).toHaveBeenCalledOnce();
  });
}
