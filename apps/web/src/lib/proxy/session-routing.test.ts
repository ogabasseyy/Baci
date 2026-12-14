import type { User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/middleware', () => ({ updateSession: vi.fn() }));

import { updateSession } from '@/lib/supabase/middleware';
import {
  isSessionRoutingEligible,
  runSessionRoutingStage,
} from './session-routing';

const AUTHENTICATED_USER: User = {
  app_metadata: {},
  aud: 'authenticated',
  created_at: '2026-09-26T00:00:00.000Z',
  id: 'user-id',
  user_metadata: {},
};

function createSupabaseResponseWithCookie(
  name: string,
  value: string,
  maxAge: number
): NextResponse {
  const response = NextResponse.next();
  response.cookies.set(name, value, {
    httpOnly: true,
    maxAge,
    path: '/',
    sameSite: 'lax',
    secure: true,
  });
  return response;
}

describe('session routing', () => {
  it('removes forged merchant context before session handling while retaining nonce and cookies', async () => {
    vi.mocked(updateSession).mockImplementation(
      async (request, initialResponse) => {
        expect(request.headers.get('x-merchant-slug')).toBeNull();
        expect(request.headers.get('x-custom-domain')).toBeNull();
        expect(request.headers.get('x-merchant-domain')).toBeNull();
        expect(request.headers.get('cookie')).toBe('session=fixture');
        expect(request.headers.get('x-nonce')).toBeTruthy();
        return {
          supabaseResponse: initialResponse ?? NextResponse.next(),
          user: AUTHENTICATED_USER,
        };
      }
    );
    await runSessionRoutingStage(
      new NextRequest('https://usebaci.com/dashboard', {
        headers: {
          'x-merchant-slug': 'forged',
          'x-custom-domain': 'forged.example',
          'x-merchant-domain': 'forged.example',
          cookie: 'session=fixture',
        },
      }),
      '/dashboard',
      'usebaci.com',
      'Mozilla'
    );
  });

  it('recognizes only auth and protected dashboard routes', () => {
    expect(isSessionRoutingEligible('/dashboard/orders')).toBe(true);
    expect(isSessionRoutingEligible('/products/iphone')).toBe(false);
  });

  it('redirects an unauthenticated protected route with its internal destination', async () => {
    vi.mocked(updateSession).mockResolvedValue({
      supabaseResponse: NextResponse.next(),
      user: null,
    });
    const response = await runSessionRoutingStage(
      new NextRequest('https://usebaci.com/dashboard/orders?tab=open'),
      '/dashboard/orders',
      'usebaci.com',
      'Mozilla'
    );
    expect(response?.headers.get('location')).toBe(
      'https://usebaci.com/login?redirect=%2Fdashboard%2Forders%3Ftab%3Dopen'
    );
  });

  it('keeps Supabase clear-cookie attributes on an unauthenticated protected redirect', async () => {
    vi.mocked(updateSession).mockResolvedValue({
      supabaseResponse: createSupabaseResponseWithCookie(
        'sb-access-token',
        '',
        0
      ),
      user: null,
    });

    const response = await runSessionRoutingStage(
      new NextRequest('https://usebaci.com/dashboard/orders'),
      '/dashboard/orders',
      'usebaci.com',
      'Mozilla'
    );

    expect(response?.headers.get('location')).toBe(
      'https://usebaci.com/login?redirect=%2Fdashboard%2Forders'
    );
    expect(response?.cookies.get('sb-access-token')).toMatchObject({
      httpOnly: true,
      maxAge: 0,
      path: '/',
      sameSite: 'lax',
      secure: true,
      value: '',
    });
  });

  it('keeps Supabase refreshed-cookie attributes on an authenticated login redirect', async () => {
    vi.mocked(updateSession).mockResolvedValue({
      supabaseResponse: createSupabaseResponseWithCookie(
        'sb-refresh-token',
        'refreshed-value',
        3600
      ),
      user: AUTHENTICATED_USER,
    });

    const response = await runSessionRoutingStage(
      new NextRequest('https://usebaci.com/login?redirect=%2Fdashboard', {
        headers: { cookie: 'sb-project-auth-token=session' },
      }),
      '/login',
      'usebaci.com',
      'Mozilla'
    );

    expect(response?.headers.get('location')).toBe(
      'https://usebaci.com/dashboard'
    );
    expect(response?.cookies.get('sb-refresh-token')).toMatchObject({
      httpOnly: true,
      maxAge: 3600,
      path: '/',
      sameSite: 'lax',
      secure: true,
      value: 'refreshed-value',
    });
  });

  it.each([
    '/login',
    '/reset-password',
  ])('skips updateSession on %s when no sb-* auth cookie is present', async (authPath) => {
    vi.mocked(updateSession).mockClear();

    const response = await runSessionRoutingStage(
      new NextRequest(`https://usebaci.com${authPath}`, {
        headers: { cookie: 'baci_pref=dark' },
      }),
      authPath,
      'usebaci.com',
      'Mozilla'
    );

    expect(updateSession).not.toHaveBeenCalled();
    expect(response?.status).toBe(200);
    expect(response?.headers.get('Content-Security-Policy')).toBeTruthy();
  });

  it('calls updateSession on /login when an sb-* auth cookie is present', async () => {
    vi.mocked(updateSession).mockClear();
    vi.mocked(updateSession).mockResolvedValue({
      supabaseResponse: NextResponse.next(),
      user: null,
    });

    await runSessionRoutingStage(
      new NextRequest('https://usebaci.com/login', {
        headers: { cookie: 'sb-project-auth-token=stale-token' },
      }),
      '/login',
      'usebaci.com',
      'Mozilla'
    );

    expect(updateSession).toHaveBeenCalledTimes(1);
  });
});

it('allows just the pilot preview shell to use the existing apex session', async () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  try {
    vi.mocked(updateSession).mockImplementation(async (_request, response) => ({
      supabaseResponse: response ?? NextResponse.next(),
      user: null,
    }));
    for (const [host, path, expected] of [
      ['builder-mcp.usebaci.com', '/builder/experience/preview', 200],
      ['builder-mcp.usebaci.com', '/builder/experience/preview/other', 307],
      ['usebaci.com', '/builder/experience/preview', 307],
    ] as const) {
      const result = await runSessionRoutingStage(
        new NextRequest(`https://${host}${path}`),
        path,
        host,
        'synthetic'
      );
      expect(result?.status).toBe(expected);
      if (expected === 200)
        expect(result?.headers.get('Content-Security-Policy')).toContain(
          'https://usebaci.com/auth/builder-oauth/preview-session'
        );
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
