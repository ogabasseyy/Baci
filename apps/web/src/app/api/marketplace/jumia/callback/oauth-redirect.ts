import { createJumiaMobileReturnUrl } from '@baci/shared';
import { type NextRequest, NextResponse } from 'next/server';
import { jumiaOAuthDiagnostic } from '@/lib/jumia/oauth-diagnostic';

const OAUTH_COOKIE_NAMES = [
  'jumia_oauth_state',
  'jumia_merchant_id',
  'jumia_oauth_platform',
  'jumia_ticket_id',
  'jumia_oauth_variant',
  jumiaOAuthDiagnostic.cookieName,
] as const;

/** RFC 6749 standard error codes plus common Jumia-specific ones. */
const KNOWN_OAUTH_ERRORS = new Set([
  'access_denied',
  'invalid_request',
  'unauthorized_client',
  'server_error',
  'temporarily_unavailable',
  'invalid_scope',
]);

function safeOAuthError(rawError: string | null): string | undefined {
  if (!rawError) return undefined;
  return KNOWN_OAUTH_ERRORS.has(rawError) ? rawError : 'oauth_error';
}

function clear(response: NextResponse): NextResponse {
  for (const cookieName of OAUTH_COOKIE_NAMES) {
    response.cookies.delete(cookieName);
  }
  return response;
}

function create(
  request: NextRequest,
  query?: Record<string, string | undefined>
): NextResponse {
  const platform = request.cookies.get('jumia_oauth_platform')?.value;
  let response: NextResponse;

  if (platform === 'mobile') {
    // SAFE: this shared helper uses a hard-coded allow-listed deep-link scheme
    // and URL-encodes every query value.
    response = NextResponse.redirect(createJumiaMobileReturnUrl(query));
  } else {
    const redirectUrl = new URL('/dashboard/channels', request.url);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        redirectUrl.searchParams.set(key, value);
      }
    }
    response = NextResponse.redirect(redirectUrl);
  }

  if (request.cookies.has(jumiaOAuthDiagnostic.cookieName)) {
    response.headers.set('Cache-Control', 'private, no-store');
    return clear(response);
  }

  return response;
}

/** Builds the mobile handoff redirect after the callback state check. */
function mobileHandoff(
  request: NextRequest,
  code: string | null,
  safeError?: string
): NextResponse {
  if (safeError) return clear(create(request, { error: safeError }));
  if (!code || code.length > 2048) {
    return clear(create(request, { error: 'no_code' }));
  }

  const ticketId = request.cookies.get('jumia_ticket_id')?.value;
  if (!ticketId || ticketId.length > 200) {
    return clear(create(request, { error: 'ticket_invalid' }));
  }

  return clear(create(request, { code, ticketId }));
}

export const jumiaOAuthCallbackRedirect = {
  clear,
  create,
  mobileHandoff,
  safeOAuthError,
};
