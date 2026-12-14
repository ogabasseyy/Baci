// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { GET, OPTIONS, POST } from './route';

const owner = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: owner,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: user,
      getSession: async () => ({
        data: {
          session: {
            user: { id: 'owner' },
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
it('keeps owner auth server side, rechecks ownership, and forwards only a scoped launch or status request', async () => {
  const upstream = vi.fn(async () =>
    Response.json({ bindingId: buildId, active: true })
  );
  vi.stubGlobal('fetch', upstream);
  user.mockResolvedValue({ data: { user: { id: 'owner' } } });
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
  expect(user).toHaveBeenCalledWith('synthetic-rls');
  expect(await response.text()).not.toContain('synthetic-rls');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(upstream).toHaveBeenCalledWith(
    `${origin}/api/builder-experience/preview`,
    expect.objectContaining({
      redirect: 'error',
      headers: {
        Authorization: 'Bearer synthetic-rls',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ merchantId, buildId }),
    })
  );
  expect(JSON.stringify(upstream.mock.calls)).not.toContain('never-forward');
  const check = await GET(
    req('GET', `?merchantId=${merchantId}&bindingId=${buildId}`)
  );
  expect(await check.json()).toEqual({ active: true });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: false } });
  expect((await POST(req('POST', '', headers))).status).toBe(403);
  user.mockResolvedValue({ data: { user: null } });
  expect((await GET(req('GET', `?merchantId=${merchantId}`))).status).toBe(401);
  expect(upstream).toHaveBeenCalledTimes(2);
});
