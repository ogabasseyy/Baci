import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../onboarding-intent', () => ({
  readIntent: (value: string) =>
    value === 'signed-intent'
      ? {
          intent: {
            state: 'state',
            authorizationUrl:
              'https://project.supabase.co/auth/v1/oauth/authorize',
          },
        }
      : null,
}));

const { GET } = await import('./route');
const { continuationCookie } = await import('../continuation');

function request(kind: string, value: string, rsc = false, intent?: string) {
  return new NextRequest('https://usebaci.com/auth/builder-oauth/continue', {
    headers: {
      ...(rsc ? { RSC: '1' } : {}),
      cookie: `${continuationCookie}=${encodeURIComponent(JSON.stringify({ kind, value, intent }))}`,
    },
  });
}

afterEach(() => vi.unstubAllEnvs());

it('serves a confidential one-use GET document with an escaped refresh and fallback link', async () => {
  const response = await GET(
    request(
      'callback',
      'https://builder-auth.usebaci.com/upstream/callback?code=test&state=state'
    )
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  const html = await response.text();
  expect(html).toContain('http-equiv="refresh"');
  expect(html).toContain(
    'href="https://builder-auth.usebaci.com/upstream/callback?code=test&amp;state=state"'
  );
});

it('does not navigate to arbitrary URLs or release a forged intent', async () => {
  for (const [kind, value] of [
    [
      'callback',
      'https://evil.example/upstream/callback?code=test&state=state',
    ],
    ['existing', 'https://evil.example/auth/v1/oauth/authorize'],
    ['cancel', 'unsigned-state'],
  ]) {
    const response = await GET(request(kind, value));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('http-equiv="refresh"');
  }
});

it('revalidates the intent for the existing-account or denial destination', async () => {
  const existing = await GET(request('existing', 'signed-intent'));
  expect(await existing.text()).toContain(
    'href="https://project.supabase.co/auth/v1/oauth/authorize"'
  );
  const cancel = await GET(request('cancel', 'signed-intent'));
  expect(await cancel.text()).toContain(
    'href="https://builder-auth.usebaci.com/onboarding/cancel?state=state"'
  );
});

it('leaves the continuation cookie for the document after a Next RSC request', async () => {
  const response = await GET(request('cancel', 'signed-intent', true));
  expect(response.status).toBe(204);
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(await response.text()).toBe('');
});

it('rejects a mismatched signed onboarding state, expires the cookie, and permits a fresh valid continuation', async () => {
  const callback =
    'https://builder-auth.usebaci.com/upstream/callback?code=test';
  const mismatched = await GET(
    request(
      'onboarding-callback',
      `${callback}&state=wrong`,
      false,
      'signed-intent'
    )
  );
  expect(mismatched.status).toBe(400);
  expect(mismatched.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(await mismatched.text()).not.toContain('http-equiv="refresh"');

  const cleared = await GET(
    new NextRequest('https://usebaci.com/auth/builder-oauth/continue')
  );
  expect(cleared.status).toBe(400);
  expect(await cleared.text()).toContain('start the connection again');

  const restarted = await GET(
    request(
      'onboarding-callback',
      `${callback}&state=state`,
      false,
      'signed-intent'
    )
  );
  expect(restarted.status).toBe(200);
  expect(await restarted.text()).toContain('code=test&amp;state=state');
});
