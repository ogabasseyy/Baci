import { NextRequest, NextResponse } from 'next/server';
import { BUILDER_PILOT_MCP_ORIGIN } from '@/lib/builder-connector/resource';
import { generateCSP, generateCspNonce } from '@/lib/proxy/csp';
import { isLocalhost } from '@/lib/proxy/host';
import {
  hasStorefrontAuthSessionHint,
  sanitizeProxyRedirectPath,
} from '@/lib/proxy/request-classification';
import { buildProxyRequestHeaders } from '@/lib/proxy/request-headers';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { getRouteType } from '@/lib/proxy/routing-policy';
import { updateSession } from '@/lib/supabase/middleware';

export function isSessionRoutingEligible(pathname: string): boolean {
  return (
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/builder') ||
    pathname.startsWith('/admin') ||
    pathname === '/login' ||
    pathname === '/reset-password'
  );
}

function copySupabaseCookies(
  response: NextResponse,
  supabaseResponse: NextResponse
): NextResponse {
  for (const cookie of supabaseResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }
  return response;
}

export async function runSessionRoutingStage(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string
): Promise<NextResponse | null> {
  const isProtectedRoute =
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/builder') ||
    pathname.startsWith('/admin');
  const isAuthRoute = pathname === '/login' || pathname === '/reset-password';
  if (!isProtectedRoute && !isAuthRoute) return null;

  const routeType = getRouteType(pathname);
  const isLocal = isLocalhost(hostname);
  const nonce = generateCspNonce();
  const csp = generateCSP(routeType, isLocal, nonce);
  const requestHeaders = buildProxyRequestHeaders(request);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const modifiedRequest = new NextRequest(request, { headers: requestHeaders });
  const initialResponse = NextResponse.next({
    request: { headers: requestHeaders },
  });

  if (isAuthRoute && !hasStorefrontAuthSessionHint(request)) {
    return applySecurityHeaders(
      initialResponse,
      pathname,
      userAgent,
      routeType,
      isLocal,
      nonce,
      undefined,
      hostname
    );
  }

  const { supabaseResponse, user } = await updateSession(
    modifiedRequest,
    initialResponse
  );

  // Only this empty shell can request an owner-checked launch from Baci.
  const pilotShell =
    process.env.BUILDER_PRIVATE_PILOT === '1' &&
    request.nextUrl.origin === BUILDER_PILOT_MCP_ORIGIN &&
    pathname === '/builder/experience/preview';
  if (isProtectedRoute && !user && !pilotShell) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set(
      'redirect',
      `${pathname}${request.nextUrl.search}${request.nextUrl.hash}`
    );
    return applySecurityHeaders(
      copySupabaseCookies(NextResponse.redirect(url), supabaseResponse),
      pathname,
      userAgent,
      routeType,
      isLocal,
      nonce,
      undefined,
      hostname
    );
  }
  if (isAuthRoute && user) {
    const redirectTo = sanitizeProxyRedirectPath(
      request.nextUrl.searchParams.get('redirect') ??
        request.nextUrl.searchParams.get('redirectTo')
    );
    const redirectUrl = new URL(redirectTo, request.nextUrl.origin);
    const url = request.nextUrl.clone();
    url.pathname = redirectUrl.pathname;
    url.search = redirectUrl.search;
    url.hash = redirectUrl.hash;
    return applySecurityHeaders(
      copySupabaseCookies(NextResponse.redirect(url), supabaseResponse),
      pathname,
      userAgent,
      routeType,
      isLocal,
      nonce,
      undefined,
      hostname
    );
  }
  return applySecurityHeaders(
    supabaseResponse,
    pathname,
    userAgent,
    routeType,
    isLocal,
    nonce,
    undefined,
    hostname
  );
}
