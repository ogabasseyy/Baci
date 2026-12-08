import { createServerClient } from '@supabase/ssr';
import type { NextRequest } from 'next/server';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/env';
import { createTimeoutComposedFetch } from '@/lib/supabase/compose-fetch-signal';
import { createPublicClient } from '@/lib/supabase/public';
import type { Database } from '@/types/supabase';

const ANALYTICS_CONTEXT_TIMEOUT_MS = 10_000;
// Match GoTrue's 90s expiry margin plus request headroom so active sessions do
// not cross GoTrue's proactive-refresh threshold mid-request.
const SESSION_EXPIRY_MARGIN_MS = 120_000;

function isSupabaseAuthCookieName(cookieName: string): boolean {
  const normalized = cookieName.toLowerCase();
  const baseName = normalized.replace(/\.\d+$/, '');
  return (
    baseName === 'supabase-auth-token' ||
    (baseName.startsWith('sb-') &&
      baseName.includes('auth-token') &&
      !baseName.endsWith('-code-verifier'))
  );
}

function decodeJwtExpirySeconds(accessToken: string): number | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    ) as unknown;
    if (
      payload &&
      typeof payload === 'object' &&
      'exp' in payload &&
      typeof payload.exp === 'number' &&
      Number.isFinite(payload.exp)
    ) {
      return payload.exp;
    }
  } catch {
    // Malformed JWT payloads must not be trusted.
  }
  return -1;
}

function decodeSessionCookiePayload(rawValue: string): unknown {
  const payload = rawValue.startsWith('base64-')
    ? Buffer.from(rawValue.slice(7), 'base64url').toString('utf8')
    : rawValue;
  return JSON.parse(payload);
}

function hasActiveSupabaseSessionCookie(
  request: Pick<NextRequest, 'cookies'>
): boolean {
  const grouped = new Map<string, Array<{ index: number; value: string }>>();

  for (const cookie of request.cookies.getAll()) {
    if (!cookie.value || !isSupabaseAuthCookieName(cookie.name)) continue;
    const chunkMatch = /^(.*)\.(\d+)$/.exec(cookie.name);
    const baseName = chunkMatch ? chunkMatch[1] : cookie.name;
    const index = chunkMatch ? Number(chunkMatch[2]) : -1;
    const parts = grouped.get(baseName) ?? [];
    parts.push({ index, value: cookie.value });
    grouped.set(baseName, parts);
  }

  for (const parts of grouped.values()) {
    const joined = parts
      .sort((a, b) => a.index - b.index)
      .map((part) => part.value)
      .join('');
    try {
      const parsed = decodeSessionCookiePayload(joined);
      if (!parsed || typeof parsed !== 'object') continue;
      const accessToken =
        'access_token' in parsed ? parsed.access_token : undefined;
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        continue;
      }
      const expiresAt = 'expires_at' in parsed ? parsed.expires_at : undefined;
      if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
        continue;
      }
      const jwtExp = decodeJwtExpirySeconds(accessToken);
      const effectiveExpiresAt =
        jwtExp === null ? expiresAt : Math.min(expiresAt, jwtExp);
      if (effectiveExpiresAt * 1_000 <= Date.now() + SESSION_EXPIRY_MARGIN_MS) {
        continue;
      }
      return true;
    } catch {
      // Ignore malformed/corrupted session cookies just as @supabase/ssr does.
    }
  }

  return false;
}

/** Checks whether the request includes a non-empty Supabase session cookie. */
export function hasAnalyticsAuthCookie(
  request: Pick<NextRequest, 'cookies'>
): boolean {
  return request.cookies
    .getAll()
    .some(
      (cookie) =>
        cookie.value.length > 0 && isSupabaseAuthCookieName(cookie.name)
    );
}

function createCookieAnalyticsFetch(anonKey: string): typeof fetch {
  const boundedFetch = createTimeoutComposedFetch(ANALYTICS_CONTEXT_TIMEOUT_MS);
  return async (input, init = {}) => {
    const requestUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    // Never refresh or mutate GoTrue sessions from background analytics pings.
    if (requestUrl.includes('/auth/v1/')) {
      return Response.json(
        { error: 'session_refresh_disabled' },
        { status: 401 }
      );
    }

    const response = await boundedFetch(input, init);
    if (response.status !== 401) {
      return response;
    }

    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    const authHeader = headers.get('authorization');
    const anonBearer = `Bearer ${anonKey}`;
    const method = (
      init.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    // If a stale or revoked user JWT fails PostgREST auth, retry once as anon
    // so published storefront analytics degrade safely instead of failing 500.
    if (
      requestUrl.includes('/rest/v1/') &&
      (method === 'GET' || method === 'HEAD') &&
      authHeader &&
      authHeader !== anonBearer
    ) {
      await response.body?.cancel();
      headers.set('authorization', anonBearer);
      if (!headers.has('apikey')) {
        headers.set('apikey', anonKey);
      }
      return boundedFetch(input, { ...init, headers });
    }

    return response;
  };
}

/**
 * Selects the context-resolution Supabase client for analytics ingress routes.
 *
 * Anonymous or expired-session traffic uses `createPublicClient` to avoid SSR
 * cookie and token-refresh errors, while requests carrying an active Supabase
 * session cookie use a read-only cookie-aware client so owners and staff
 * previewing unpublished stores stay verified under RLS.
 */
export function createAnalyticsContextClient(
  request: Pick<NextRequest, 'cookies'>
) {
  if (!hasActiveSupabaseSessionCookie(request)) {
    return createPublicClient({ clientInfo: 'analytics-context' });
  }

  const anonKey = getSupabaseAnonKey();
  return createServerClient<Database>(getSupabaseUrl(), anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: () => {
        // Background analytics reads must not rotate or emit auth cookies.
      },
    },
    global: {
      fetch: createCookieAnalyticsFetch(anonKey),
      headers: {
        'X-Client-Info': 'analytics-context',
      },
    },
  });
}
