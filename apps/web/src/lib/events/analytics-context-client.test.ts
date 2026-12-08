import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEventIngressContext } from '@/lib/events/event-ingress-context';
import {
  createAnalyticsContextClient,
  hasAnalyticsAuthCookie,
} from './analytics-context-client';

const ANON_KEY = 'mock-anon-key';
const OWNER_USER_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a001';
const DRAFT_MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235';
const PUBLISHED_MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a236';

function makeJwtWithExp(expSeconds: number): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    'utf8'
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ exp: expSeconds, sub: OWNER_USER_ID }),
    'utf8'
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

function encodeSessionCookie(
  name: string,
  session: {
    access_token: string;
    expires_at: number;
    expires_in: number;
    refresh_token: string;
    token_type: 'bearer';
    user: { id: string };
  }
) {
  const encoded = Buffer.from(JSON.stringify(session), 'utf8').toString(
    'base64url'
  );
  return `${name}=base64-${encoded}`;
}

function makeRequest(cookieHeader?: string) {
  return new NextRequest('https://draftshop.usebaci.com/api/events', {
    headers: {
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      host: 'draftshop.usebaci.com',
    },
    method: 'POST',
  });
}

describe('analytics-context-client', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('detects only non-empty Supabase auth cookies', () => {
    expect(hasAnalyticsAuthCookie(makeRequest())).toBe(false);
    expect(
      hasAnalyticsAuthCookie(
        makeRequest(
          '_fbp=fb.1.2; sb-mock-auth-token=; sb-mock-auth-token-code-verifier=abc; sb-mock-auth-token-code-verifier.0=chunk-verifier'
        )
      )
    ).toBe(false);
    expect(
      hasAnalyticsAuthCookie(makeRequest('sb-mock-auth-token=base64-something'))
    ).toBe(true);
    expect(
      hasAnalyticsAuthCookie(makeRequest('sb-mock-auth-token.0=chunk-0'))
    ).toBe(true);
  });

  it('uses anon public lookup without cookies and hides unpublished merchants under RLS', async () => {
    const authHeaders: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      authHeaders.push(headers.get('authorization') ?? '');
      return Response.json(null);
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = makeRequest('_fbp=fbp.1');
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: DRAFT_MERCHANT_ID,
      request,
      supabase,
    });

    expect(authHeaders).toEqual([`Bearer ${ANON_KEY}`, `Bearer ${ANON_KEY}`]);
    expect(context).toEqual({
      merchantId: DRAFT_MERCHANT_ID,
      ok: true,
      trustLevel: 'anonymous_client',
      verified: false,
    });
  });

  it('uses the request auth cookie so owners previewing unpublished stores stay verified', async () => {
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: 'valid-owner-jwt',
      expires_at: Math.floor(Date.now() / 1_000) + 3_600,
      expires_in: 3_600,
      refresh_token: 'owner-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    });
    const requests: Array<{ auth: string | null; url: string }> = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      const auth = headers.get('authorization');
      requests.push({ auth, url });

      if (auth === 'Bearer valid-owner-jwt') {
        return Response.json({ id: DRAFT_MERCHANT_ID });
      }
      return Response.json(null);
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: DRAFT_MERCHANT_ID,
      request,
      supabase,
    });

    expect(requests.some((entry) => entry.url.includes('/auth/v1/'))).toBe(
      false
    );
    expect(requests[0]?.auth).toBe('Bearer valid-owner-jwt');
    expect(context).toEqual({
      merchantId: DRAFT_MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });
  });

  it('skips SSR refresh and falls back to anon public client when session is expired', async () => {
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: 'expired-jwt',
      expires_at: Math.floor(Date.now() / 1_000) - 600,
      expires_in: 3_600,
      refresh_token: 'stale-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    });
    const networkCalls: Array<{ auth: string | null; url: string }> = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      networkCalls.push({ auth: headers.get('authorization'), url });
      return Response.json({ id: PUBLISHED_MERCHANT_ID });
    });
    vi.stubGlobal('fetch', fetchMock);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(networkCalls.some((entry) => entry.url.includes('/auth/v1/'))).toBe(
      false
    );
    expect(networkCalls).toHaveLength(1);
    expect(networkCalls[0]?.auth).toBe(`Bearer ${ANON_KEY}`);
    expect(context).toEqual({
      merchantId: PUBLISHED_MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });
  });

  it('retries once as anon when PostgREST rejects a revoked user JWT with 401', async () => {
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: 'revoked-owner-jwt',
      expires_at: Math.floor(Date.now() / 1_000) + 3_600,
      expires_in: 3_600,
      refresh_token: 'owner-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    });
    const cancelSpy = vi.fn(async () => {});
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      if (headers.get('authorization') === 'Bearer revoked-owner-jwt') {
        const unauthorized = new Response(
          JSON.stringify({ code: 'PGRST301', message: 'JWT expired' }),
          { status: 401 }
        );
        if (unauthorized.body) {
          vi.spyOn(unauthorized.body, 'cancel').mockImplementation(cancelSpy);
        }
        return unauthorized;
      }
      return Response.json({ id: PUBLISHED_MERCHANT_ID });
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(context).toEqual({
      merchantId: PUBLISHED_MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });
  });

  it('falls back to anon public client when session cookie lacks numeric expires_at', async () => {
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: 'legacy-jwt-without-expiry',
      refresh_token: 'legacy-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    } as never);
    const networkCalls: Array<{ auth: string | null; url: string }> = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      networkCalls.push({ auth: headers.get('authorization'), url });
      return Response.json({ id: PUBLISHED_MERCHANT_ID });
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    expect(networkCalls.some((entry) => entry.url.includes('/auth/v1/'))).toBe(
      false
    );
    expect(networkCalls).toHaveLength(1);
    expect(networkCalls[0]?.auth).toBe(`Bearer ${ANON_KEY}`);
    expect(context).toEqual({
      merchantId: PUBLISHED_MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });
  });

  it('falls back to anon public client when JWT exp is expired despite future cookie expires_at', async () => {
    const nowSeconds = Math.floor(Date.now() / 1_000);
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: makeJwtWithExp(nowSeconds - 60),
      expires_at: nowSeconds + 3_600,
      expires_in: 3_600,
      refresh_token: 'owner-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    });
    const authHeaders: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      authHeaders.push(headers.get('authorization') ?? '');
      return Response.json({ id: PUBLISHED_MERCHANT_ID });
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    const context = await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    expect(authHeaders).toEqual([`Bearer ${ANON_KEY}`]);
    expect(context).toEqual({
      merchantId: PUBLISHED_MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });
  });

  it('handles a token crossing the GoTrue refresh margin mid-request without auth errors', async () => {
    vi.useFakeTimers();
    const startMs = 1_800_000_000_000;
    vi.setSystemTime(startMs);
    const expiresAtSeconds = Math.floor(startMs / 1_000) + 125;
    const jwt = makeJwtWithExp(expiresAtSeconds);
    const cookie = encodeSessionCookie('sb-mock-auth-token', {
      access_token: jwt,
      expires_at: expiresAtSeconds,
      expires_in: 3_600,
      refresh_token: 'owner-refresh-token',
      token_type: 'bearer',
      user: { id: OWNER_USER_ID },
    });
    const restAuthHeaders: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      restAuthHeaders.push(headers.get('authorization') ?? '');
      return Response.json({ id: PUBLISHED_MERCHANT_ID });
    });
    vi.stubGlobal('fetch', fetchMock);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const request = makeRequest(cookie);
    const supabase = createAnalyticsContextClient(request);
    await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    // Advance into GoTrue's 90s refresh window, then past full token expiry.
    vi.advanceTimersByTime(40_000);
    await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    vi.advanceTimersByTime(90_000);
    await resolveEventIngressContext({
      merchantId: PUBLISHED_MERCHANT_ID,
      request,
      supabase,
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(restAuthHeaders).toEqual([
      `Bearer ${jwt}`,
      `Bearer ${jwt}`,
      `Bearer ${ANON_KEY}`,
    ]);
  });
});
