// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPreviewRedeemer } from '@/lib/experience/preview-ticket';
import { GET, OPTIONS, POST } from './route';

vi.mock('server-only', () => ({}));
const connectionId = '44444444-4444-4444-8444-444444444444';
const actor = '33333333-3333-4333-8333-333333333333';
beforeEach(() => {
  grantCheck.mockResolvedValue({ data: true });
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', buildId);
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID', actor);
});
const grantCheck = vi.hoisted(() => vi.fn());
const owner = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: owner,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters = new Map<string, string>();
      return {
        select: vi.fn().mockReturnThis(),
        eq(field: string, value: string) {
          filters.set(field, value);
          return this;
        },
        async maybeSingle() {
          if (filters.get('merchant_id') !== merchantId) return { data: null };
          const id = filters.get('id');
          if (table === 'experience_builds' && id === buildId)
            return {
              data: {
                experience_jobs: {
                  connection_id: connectionId,
                  grant_version: 1,
                },
              },
            };
          const bindingOwner =
            id === buildId ? actor : id === actor ? buildId : null;
          if (
            table === 'experience_preview_bindings' &&
            bindingOwner &&
            filters.get('actor_user_id') === bindingOwner
          )
            return { data: { id } };
          return { data: null };
        },
      };
    },
    rpc: async (name: string, args: unknown) =>
      name === 'experience_require_owner' ? grantCheck(args) : { data: true },
    auth: {
      getUser: user,
      getSession: async () => ({
        data: {
          session: {
            user: { id: actor },
            access_token: 'synthetic-rls',
            refresh_token: 'never-forward',
          },
        },
      }),
    },
  }),
}));
const merchantId = '11111111-1111-4111-8111-111111111111';
const buildId = '22222222-2222-4222-8222-222222222222';
const origin = 'https://builder-mcp.usebaci.com';
const endpoint = 'https://usebaci.com/auth/builder-oauth/preview-session';
const req = (
  method: string,
  params = '',
  headers: Record<string, string> = {}
) =>
  new NextRequest(endpoint + params, {
    method,
    headers: { origin, 'content-type': 'application/json', ...headers },
    ...(method === 'POST'
      ? { body: JSON.stringify({ merchantId, buildId }) }
      : {}),
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});
it('allows only the dedicated pilot origin on the platform and rejects missing proof', async () => {
  expect(
    OPTIONS(req('OPTIONS')).headers.get('access-control-allow-origin')
  ).toBe(origin);
  for (const other of [
    'null',
    'https://store.usebaci.com',
    `${origin}.example.org`,
  ]) {
    const denied = await GET(
      req('GET', `?merchantId=${merchantId}`, { origin: other })
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.has('access-control-allow-origin')).toBe(false);
  }
  expect(
    (
      await GET(
        new NextRequest('https://store.usebaci.com', { headers: { origin } })
      )
    ).status
  ).toBe(403);
  expect((await POST(req('POST'))).status).toBe(403);
  expect(user).not.toHaveBeenCalled();
});
it('keeps owner auth server side, rechecks ownership, and forwards only a scoped launch ticket and checks status locally', async () => {
  const upstream = vi.fn(async () =>
    Response.json({ bindingId: buildId, active: true })
  );
  vi.stubGlobal('fetch', upstream);
  user.mockResolvedValue({ data: { user: { id: actor } } });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  const probe = await GET(req('GET', `?merchantId=${merchantId}`));
  const { csrf } = await probe.json();
  const cookie = probe.headers.get('set-cookie')?.split(';')[0] ?? '';
  expect(cookie).toContain('__Host-');
  const headers = { cookie, 'x-preview-csrf': csrf };
  expect(
    (await POST(req('POST', '', { ...headers, 'x-preview-csrf': 'wrong' })))
      .status
  ).toBe(403);
  const response = await POST(req('POST', '', headers));
  expect(response.status).toBe(200);
  expect(user).toHaveBeenCalledWith();
  expect(await response.text()).not.toContain('synthetic-rls');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(upstream).toHaveBeenCalledWith(
    `${origin}/api/builder-experience/preview`,
    expect.objectContaining({
      redirect: 'error',
      headers: {
        Authorization: expect.stringMatching(
          /^Bearer [A-Za-z0-9_-]+\.[0-9a-f]{64}$/
        ),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ merchantId, buildId }),
    })
  );
  expect(JSON.stringify(upstream.mock.calls)).not.toMatch(
    /synthetic-rls|never-forward/
  );
  const check = await GET(
    req('GET', `?merchantId=${merchantId}&bindingId=${buildId}`)
  );
  expect(await check.json()).toEqual({ active: true });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: false } });
  expect((await POST(req('POST', '', headers))).status).toBe(403);
  user.mockResolvedValue({ data: { user: null } });
  expect((await GET(req('GET', `?merchantId=${merchantId}`))).status).toBe(401);
  expect(upstream).toHaveBeenCalledOnce();
});

it('requires the configured pilot and an allowed owner before relaying any credentials', async () => {
  const upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  user.mockResolvedValue({ data: { user: { id: merchantId } } });
  const status = () =>
    GET(req('GET', `?merchantId=${merchantId}&bindingId=${buildId}`));
  expect((await status()).status).toBe(403);
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', '');
  user.mockClear();
  expect((await status()).status).toBe(403);
  expect(user).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});
it('binds CSRF proof to the merchant and enforces the original expiry across probes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
  owner.mockImplementation(async (_client, _user, { requestedMerchantId }) => ({
    merchantId: requestedMerchantId,
    staffAccess: { isOwner: true },
  }));
  user.mockResolvedValue({ data: { user: { id: actor } } });
  const probe = await GET(req('GET', `?merchantId=${merchantId}`));
  const cookie = probe.headers.get('set-cookie')?.split(';')[0] ?? '';
  const { csrf } = await probe.json();
  expect(cookie).not.toContain(csrf);
  const other = await GET(req('GET', `?merchantId=${buildId}`, { cookie }));
  expect(other.headers.get('set-cookie')).toBeNull();
  const post = (proof: string) =>
    POST(req('POST', '', { cookie, 'x-preview-csrf': proof }));
  expect((await post((await other.json()).csrf)).status).toBe(403);
  vi.setSystemTime(Date.now() + 601000);
  expect((await post(csrf)).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it('only admits the confirmed onboarding address when the actor differs from the original owner', async () => {
  const upstream = vi.fn(async () => Response.json({ active: true }));
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  const status = () =>
    GET(req('GET', `?merchantId=${merchantId}&bindingId=${actor}`));
  const account = { id: buildId, email: 'owner@example.com' };
  user.mockResolvedValue({ data: { user: account } });
  expect((await status()).status).toBe(403);
  user.mockResolvedValue({
    data: { user: { ...account, email_confirmed_at: '2026-01-01T00:00:00Z' } },
  });
  expect((await status()).status).toBe(200);
  expect(upstream).not.toHaveBeenCalled();
});

it('rejects another actor’s binding and a build from a different merchant', async () => {
  const upstream = vi.fn(async () => Response.json({ active: true }));
  vi.stubGlobal('fetch', upstream);
  user.mockResolvedValue({ data: { user: { id: actor } } });
  owner.mockImplementation(async (_client, _user, { requestedMerchantId }) => ({
    merchantId: requestedMerchantId,
    staffAccess: { isOwner: true },
  }));
  const otherBinding = await GET(
    req('GET', `?merchantId=${merchantId}&bindingId=${actor}`)
  );
  expect(otherBinding.status).toBe(403);
  const probe = await GET(req('GET', `?merchantId=${actor}`));
  const response = await POST(
    new NextRequest(endpoint, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: probe.headers.get('set-cookie')?.split(';')[0] ?? '',
        'x-preview-csrf': (await probe.json()).csrf,
      },
      body: JSON.stringify({ merchantId: actor, buildId }),
    })
  );
  expect(response.status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it('launches with the enrolled owner’s own linked grant and rejects the original pilot actor’s grant', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const enrolled = '55555555-5555-4555-8555-555555555555';
  user.mockResolvedValue({
    data: {
      user: {
        id: enrolled,
        email: 'owner@example.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
      },
    },
  });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  const grant = {
    connectionId,
    actorUserId: enrolled,
    grantVersion: 1,
    allowedMerchantIds: [merchantId],
    scopes: ['storefront.read', 'storefront.write'],
    status: 'active',
    revokedAt: null,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  };
  const readConnection = vi.fn(async () => grant);
  const resolveLinkedAccessToken = vi.fn(async () => 'synthetic');
  const redeem = createPreviewRedeemer('A'.repeat(43), {
    readConnection,
    resolveLinkedAccessToken,
  });
  vi.setSystemTime(Date.now() + 1);
  const upstream = vi.fn(async (_url: string, init: RequestInit) => {
    const ticket =
      new Headers(init.headers).get('authorization')?.slice(7) ?? '';
    try {
      const result = await redeem(ticket, JSON.parse(String(init.body)));
      return Response.json({
        active: result.identity.actorUserId === enrolled,
      });
    } catch {
      return new Response(null, { status: 403 });
    }
  });
  vi.stubGlobal('fetch', upstream);
  const probe = await GET(req('GET', `?merchantId=${merchantId}`));
  const headers = {
    cookie: probe.headers.get('set-cookie')?.split(';')[0] ?? '',
    'x-preview-csrf': (await probe.json()).csrf,
  };
  const launch = () => POST(req('POST', '', headers));
  expect(await (await launch()).json()).toEqual({ active: true });
  expect(readConnection).toHaveBeenCalledWith(connectionId);
  readConnection.mockResolvedValueOnce({ ...grant, actorUserId: actor });
  expect((await launch()).status).toBe(403);
  expect(resolveLinkedAccessToken).toHaveBeenCalledOnce();
});

it('rejects a confirmed address reassigned to an owner without the original linked grant', async () => {
  const upstream = vi.fn(async () => Response.json({ active: true }));
  vi.stubGlobal('fetch', upstream);
  user.mockResolvedValue({
    data: {
      user: {
        id: buildId,
        email: 'owner@example.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
      },
    },
  });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  grantCheck.mockResolvedValue({ data: null, error: { code: '42501' } });
  const probe = await GET(req('GET', `?merchantId=${merchantId}`));
  const headers = {
    cookie: probe.headers.get('set-cookie')?.split(';')[0] ?? '',
    'x-preview-csrf': (await probe.json()).csrf,
  };
  expect((await POST(req('POST', '', headers))).status).toBe(403);
  expect(grantCheck).toHaveBeenCalledWith({
    p_merchant: merchantId,
    p_connection: connectionId,
    p_version: 1,
  });
  expect(upstream).not.toHaveBeenCalled();
});
it('preserves retryable pilot failures without leaking response bodies', async () => {
  user.mockResolvedValue({ data: { user: { id: actor } } });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  const probe = await GET(req('GET', `?merchantId=${merchantId}`));
  const headers = {
    cookie: probe.headers.get('set-cookie')?.split(';')[0] ?? '',
    'x-preview-csrf': (await probe.json()).csrf,
  };
  for (const status of [503, 429, 403, 401]) {
    vi.stubGlobal('fetch', async () => new Response('private', { status }));
    const response = await POST(req('POST', '', headers));
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain('private');
  }
});
