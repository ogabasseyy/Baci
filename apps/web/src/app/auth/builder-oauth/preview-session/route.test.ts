// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, OPTIONS, POST } from './route';

vi.mock('server-only', () => ({}));
const actor = '33333333-3333-4333-8333-333333333333';
beforeEach(() => {
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', buildId);
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID', actor);
});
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
                experience_jobs: { connection_id: actor, grant_version: 1 },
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
    rpc: async () => ({ data: true }),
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
