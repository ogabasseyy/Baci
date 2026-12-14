import { type NextRequest, NextResponse } from 'next/server';
import {
  BUILDER_PILOT_MCP_ORIGIN,
  BUILDER_PREVIEW_SESSION_URL,
} from '@/lib/builder-connector/resource';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { createClient } from '@/lib/supabase/server';
import {
  experiencePreviewInput,
  experiencePreviewStatusInput,
} from '@/schemas/experience-preview';

const csrfCookie = '__Host-baci-preview-csrf';
const previewUrl = `${BUILDER_PILOT_MCP_ORIGIN}/api/builder-experience/preview`;
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  Vary: 'Origin',
  'Referrer-Policy': 'no-referrer',
};
const cors = {
  ...privateHeaders,
  'Access-Control-Allow-Origin': BUILDER_PILOT_MCP_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
};
function trusted(req: NextRequest) {
  return (
    req.nextUrl.origin === new URL(BUILDER_PREVIEW_SESSION_URL).origin &&
    req.headers.get('origin') === BUILDER_PILOT_MCP_ORIGIN &&
    !req.headers.has('authorization')
  );
}
function denied() {
  return new Response(null, { status: 403, headers: privateHeaders });
}
function unavailable(status: number) {
  return Response.json({ active: false }, { status, headers: cors });
}
export function OPTIONS(req: NextRequest) {
  if (!trusted(req)) return denied();
  return new Response(null, {
    status: 204,
    headers: {
      ...cors,
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'content-type, x-preview-csrf',
    },
  });
}

// The session stays on the apex. Only the fixed Baci pilot receives the
// validated owner's access token, never the browser, cookies or refresh token.
async function ownerRequest(
  req: NextRequest,
  merchantId: string,
  operation?: { body: string } | { bindingId: string }
) {
  try {
    const client = await createClient();
    // Read the credential only, then verify that exact token with Supabase.
    const {
      data: { session },
      error: sessionError,
    } = await client.auth.getSession();
    if (sessionError || !session?.access_token) return unavailable(401);
    const { data, error } = await client.auth.getUser(session.access_token);
    if (error || !data.user) return unavailable(401);
    const merchant = await getMerchantForApiRequest(client, data.user.id, {
      requestedMerchantId: merchantId,
    });
    if (!merchant?.staffAccess.isOwner || merchant.merchantId !== merchantId)
      return unavailable(403);
    if (!operation) {
      const previous = req.cookies.get(csrfCookie)?.value;
      const csrf =
        previous && /^[a-f0-9-]{36}$/.test(previous)
          ? previous
          : crypto.randomUUID();
      const response = NextResponse.json({ csrf }, { headers: cors });
      response.cookies.set(csrfCookie, csrf, {
        httpOnly: true,
        secure: true,
        path: '/',
        sameSite: 'strict',
        maxAge: 600,
      });
      return response;
    }
    const launch = 'body' in operation;
    const endpoint = launch
      ? previewUrl
      : previewUrl +
        '?' +
        new URLSearchParams({ merchantId, bindingId: operation.bindingId });
    const upstream = await fetch(endpoint, {
      method: launch ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([
        req.signal,
        AbortSignal.timeout(launch ? 60000 : 10000),
      ]),
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(launch ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(launch ? { body: operation.body } : {}),
    });
    if (!upstream.ok) return unavailable(upstream.status === 401 ? 401 : 403);
    const result = await upstream.json();
    return Response.json(
      launch ? result : { active: result?.active === true },
      { headers: cors }
    );
  } catch {
    return unavailable(503);
  }
}
export function GET(req: NextRequest) {
  if (!trusted(req)) return denied();
  const query = req.nextUrl.searchParams;
  if (!query.has('bindingId')) {
    const merchant = experiencePreviewInput.shape.merchantId.safeParse(
      query.get('merchantId')
    );
    return merchant.success
      ? ownerRequest(req, merchant.data)
      : unavailable(400);
  }
  const parsed = experiencePreviewStatusInput.safeParse(
    Object.fromEntries(query)
  );
  return parsed.success
    ? ownerRequest(req, parsed.data.merchantId, {
        bindingId: parsed.data.bindingId,
      })
    : unavailable(400);
}
export async function POST(req: NextRequest) {
  if (!trusted(req)) return denied();
  const csrf = req.cookies.get(csrfCookie)?.value;
  if (
    !csrf ||
    req.headers.get('x-preview-csrf') !== csrf ||
    req.headers.get('content-type') !== 'application/json'
  )
    return unavailable(403);
  const body = await readBoundedJsonBody(req, 4096);
  const parsed = body.ok ? experiencePreviewInput.safeParse(body.body) : null;
  if (!parsed?.success) return unavailable(400);
  return ownerRequest(req, parsed.data.merchantId, {
    body: JSON.stringify(parsed.data),
  });
}
