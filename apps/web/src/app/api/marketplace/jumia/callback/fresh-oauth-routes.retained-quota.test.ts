import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaTokenResponseSchema } from '@/schemas/jumia';
import { POST } from '../connect/exchange/route';
import { GET } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const TICKET_ID = '00000000-0000-4000-8000-000000000099';
const CLAIM = 'exchange_jumia_oauth_handoff_ticket';
const RELEASE = 'release_jumia_oauth_handoff_ticket';
const FINALIZE = 'finalize_jumia_oauth_handoff_ticket';
const PERSIST = 'persist_jumia_oauth_integrations_atomically';
const TOKENS = {
  access_token: 'synthetic-access',
  refresh_token: 'synthetic-refresh',
  expires_in: 3600,
  token_type: 'Bearer',
};
const SHOP = {
  id: 'fresh-shop',
  name: 'Fresh shop',
  email: 'shop@example.com',
  businessClients: [
    {
      name: 'Jumia Nigeria',
      code: 'jumia_ng',
      countryCode: 'NG',
      countryName: 'Nigeria',
      status: 'active',
      shortCode: 'NG',
    },
  ],
};
vi.hoisted(() =>
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-test-role')
);
const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  getLegacyShops: vi.fn(),
  discover: vi.fn(),
  exchange: vi.fn(),
  permitted: vi.fn(),
  selected: vi.fn(),
}));

const supabase = {
  rpc: mock.rpc,
  from: () => ({
    select: () => ({
      eq: () => ({ eq: async () => ({ data: [], error: null }) }),
    }),
  }),
};

vi.mock(import('@/env'), async (importOriginal) => ({
  ...(await importOriginal()),
  getConfiguredAppUrl: () => 'https://usebaci.com',
  getJumiaClientId: () => 'synthetic-client',
  getJumiaClientSecret: () => 'synthetic-secret',
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: async () => ({
    user: { id: 'synthetic-user' },
    supabase,
  }),
  getMerchantIdForApiUser: async () => MERCHANT_ID,
  getUserAccess: async () => ({ merchantId: MERCHANT_ID }),
  hasPermission: mock.permitted,
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  getMerchantFeatureAccess: async () => ({ allowed: true, error: null }),
}));
vi.mock(import('@/lib/jumia/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  exchangeJumiaCode: mock.exchange,
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: class {
    getShops = mock.getLegacyShops;
  },
}));
vi.mock('@/lib/jumia/jumia-fresh-oauth-shops', () => ({
  isJumiaFreshOAuthShopQuotaSelected: mock.selected,
  discoverFreshJumiaOAuthShops: mock.discover,
}));

function browserCallback(merchantCookie = true) {
  return GET(
    new NextRequest(
      'https://usebaci.com/api/marketplace/jumia/callback?code=code&state=state',
      {
        headers: {
          cookie:
            'jumia_oauth_state=state' +
            (merchantCookie ? `; jumia_merchant_id=${MERCHANT_ID}` : ''),
        },
      }
    )
  );
}

function mobileExchange() {
  return POST(
    new NextRequest(
      'https://usebaci.com/api/marketplace/jumia/connect/exchange',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'code', ticketId: TICKET_ID }),
      }
    )
  );
}

describe('selected fresh OAuth shop quota in browser and mobile routes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('JUMIA_ENVIRONMENT', 'production');
    mock.selected.mockReturnValue(true);
    mock.permitted.mockReturnValue(true);
    mock.exchange.mockResolvedValue(TOKENS);
    mock.discover.mockResolvedValue(null);
    mock.getLegacyShops.mockResolvedValue([{ ...SHOP, id: 'legacy-shop' }]);
    mock.rpc.mockResolvedValue({ data: true, error: null });
  });

  afterEach(vi.unstubAllEnvs);
  it.each([
    ['unavailable discovery', null, 3600, 1],
    ['empty discovery', [], 3600, 1],
    ['unrepresentable token expiry', [SHOP], 10_000_000_000_000, 0],
  ] as const)('clears spent browser state without persistence after %s', async (_, shops, expires_in, reads) => {
    mock.exchange.mockResolvedValueOnce(
      JumiaTokenResponseSchema.parse({ ...TOKENS, expires_in })
    );
    mock.discover.mockResolvedValue(shops);
    const response = await browserCallback();
    expect(mock.discover).toHaveBeenCalledTimes(reads);
    expect(response.headers.get('location')).toBe(
      'https://usebaci.com/dashboard/channels?error=shop_discovery_reconnect'
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.cookies.get('jumia_oauth_state')?.value).toBe('');
    expect(response.cookies.get('jumia_merchant_id')?.value).toBe('');
    expect(mock.getLegacyShops).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('does not exchange on revoked browser integration access', async () => {
    mock.permitted.mockReturnValue(false);
    const response = await browserCallback();
    expect(response.headers.get('location')).toContain('error=forbidden');
    expect(mock.exchange).not.toHaveBeenCalled();
    expect(mock.discover).not.toHaveBeenCalled();
  });

  it.each([
    ['missing merchant cookie', false, 'production', 'session_expired'],
    ['missing environment', true, undefined, 'oauth_not_configured'],
    ['invalid environment', true, 'sandbox', 'oauth_not_configured'],
  ] as const)('clears browser OAuth state without exchange for %s', async (_, merchantCookie, environment, error) => {
    vi.stubEnv('JUMIA_ENVIRONMENT', environment);
    const response = await browserCallback(merchantCookie);

    expect(response.headers.get('location')).toBe(
      `https://usebaci.com/dashboard/channels?error=${error}`
    );
    expect(mock.exchange).not.toHaveBeenCalled();
    expect(mock.discover).not.toHaveBeenCalled();
    expect(mock.getLegacyShops).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
    expect({
      cacheControl: response.headers.get('cache-control'),
      expiredCookies: response.cookies
        .getAll()
        .filter(({ value, expires }) => {
          const timestamp =
            expires instanceof Date ? expires.getTime() : expires;
          return value === '' && timestamp === 0;
        })
        .map(({ name }) => name)
        .sort(),
    }).toEqual({
      cacheControl: 'private, no-store',
      expiredCookies: [
        'jumia_merchant_id',
        'jumia_oauth_diagnostic',
        'jumia_oauth_platform',
        'jumia_oauth_state',
        'jumia_oauth_variant',
        'jumia_ticket_id',
      ],
    });
  });

  it.each([
    undefined,
    'sandbox',
  ])('releases the unspent mobile ticket if explicit environment is %s', async (environment) => {
    vi.stubEnv('JUMIA_ENVIRONMENT', environment);
    const response = await mobileExchange();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'OAuth not configured',
    });
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([CLAIM, RELEASE]);
    expect(mock.exchange).not.toHaveBeenCalled();
    expect(mock.discover).not.toHaveBeenCalled();
    expect(mock.getLegacyShops).not.toHaveBeenCalled();
  });

  it.each([
    { case: 'unavailable', shops: null },
    { case: 'empty', shops: [] },
  ])('leaves the spent mobile ticket claimed without persistence on $case discovery', async ({
    shops,
  }) => {
    mock.discover.mockResolvedValue(shops);
    const response = await mobileExchange();

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      code: 'jumia_oauth_shop_discovery_reconnect',
      error: expect.stringMatching(/reconnect Jumia.*fresh OAuth flow/),
    });
    expect(mock.rpc.mock.calls).toEqual([
      [CLAIM, { p_merchant_id: MERCHANT_ID, p_ticket_id: TICKET_ID }],
    ]);
    expect(mock.getLegacyShops).not.toHaveBeenCalled();
  });

  it('does not exchange or discover without an atomic mobile ticket claim', async () => {
    mock.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await mobileExchange()).status).toBe(403);
    expect(mock.exchange).not.toHaveBeenCalled();
    expect(mock.discover).not.toHaveBeenCalled();
  });

  it('still releases the mobile ticket after a rejected token exchange', async () => {
    mock.exchange.mockRejectedValueOnce(
      new Error('Synthetic exchange rejection')
    );
    expect((await mobileExchange()).status).toBe(500);
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([CLAIM, RELEASE]);
    expect(mock.discover).not.toHaveBeenCalled();
  });

  it.each([
    { platform: 'browser', run: browserCallback, operations: [PERSIST] },
    {
      platform: 'mobile',
      run: mobileExchange,
      operations: [CLAIM, PERSIST, FINALIZE],
    },
  ])('uses the same origin for exchange and discovery and persists only genuine $platform shops', async ({
    platform,
    run,
    operations,
  }) => {
    mock.discover.mockResolvedValue([SHOP]);
    const response = await run();

    if (platform === 'browser') {
      expect(response.headers.get('location')).toContain(
        'success=jumia_connected&shops=fresh-shop'
      );
    } else {
      await expect(response.json()).resolves.toEqual({
        success: true,
        shops: ['fresh-shop'],
      });
      expect(mock.rpc.mock.invocationCallOrder[0]).toBeLessThan(
        mock.exchange.mock.invocationCallOrder[0]
      );
    }
    expect(mock.exchange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ environment: 'production' })
    );
    expect(mock.discover).toHaveBeenCalledExactlyOnceWith({
      accessToken: 'synthetic-access',
      environment: 'production',
      signal: expect.any(AbortSignal),
      tokenExpiresAt: expect.any(Date),
    });
    expect(mock.exchange.mock.invocationCallOrder[0]).toBeLessThan(
      mock.discover.mock.invocationCallOrder[0]
    );
    expect(mock.getLegacyShops).not.toHaveBeenCalled();
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(operations);
    expect(mock.rpc).toHaveBeenCalledWith(
      PERSIST,
      expect.objectContaining({
        p_integrations: [
          expect.objectContaining({ shop_id: 'fresh-shop', is_active: true }),
        ],
      })
    );
  });
});
