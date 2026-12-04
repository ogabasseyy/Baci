import { type NextRequest, NextResponse } from 'next/server';
import { escapeHtmlAttribute } from '@/lib/sanitize';
import { builderContinuationSchema } from '@/schemas/builder-upstream-oauth';
import { BUILDER_CALLBACK } from '../authorize/authorization';
import { parseBuilderCallback } from '../authorize/parse-builder-callback';
import { continuationCookie, continuationCookieOptions } from '../continuation';
import { readIntent } from '../onboarding-intent';

function readDestination(raw: string | undefined) {
  if (!raw || raw.length > 4096) return null;
  try {
    const continuation = builderContinuationSchema.parse(JSON.parse(raw));
    const { kind, value } = continuation;
    if (kind === 'callback') {
      return (
        parseBuilderCallback(value, 'approve') ??
        parseBuilderCallback(value, 'deny')
      );
    }
    const flow = readIntent(
      kind === 'onboarding-callback' ? continuation.intent : value
    );
    if (!flow) return null;
    if (kind === 'existing') return flow.intent.authorizationUrl;

    if (kind === 'onboarding-callback') {
      const callback = parseBuilderCallback(value, 'approve');
      return callback &&
        new URL(callback).searchParams.get('state') === flow.intent.state
        ? callback
        : null;
    }

    const cancel = new URL('/onboarding/cancel', BUILDER_CALLBACK);
    cancel.searchParams.set('state', flow.intent.state);
    return cancel.href;
  } catch {
    return null;
  }
}

export function GET(request: NextRequest) {
  // Next can prefetch a same-origin action redirect as an RSC request.
  // Leave the cookie for the document navigation that follows.
  if (request.headers.get('rsc') === '1') {
    return new NextResponse(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const destination = readDestination(
    request.cookies.get(continuationCookie)?.value
  );
  const href = destination && escapeHtmlAttribute(destination);
  const response = new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Baci Storefront Builder</title>
${href ? `<meta http-equiv="refresh" content="0;url=${href}">` : ''}
</head><body><main><h1>Baci Storefront Builder</h1>
${href ? `<p><a href="${href}">Continue</a></p>` : '<p>Return to ChatGPT and start the connection again.</p>'}
</main></body></html>`,
    {
      status: href ? 200 : 400,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    }
  );
  response.cookies.set(continuationCookie, '', {
    ...continuationCookieOptions,
    maxAge: 0,
  });
  return response;
}
