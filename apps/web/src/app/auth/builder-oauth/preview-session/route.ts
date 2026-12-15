import { createHmac, timingSafeEqual } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import {
  BUILDER_PILOT_MCP_ORIGIN,
  BUILDER_PREVIEW_SESSION_URL,
} from '@/lib/builder-connector/resource';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { issuePreviewTicket } from '@/lib/experience/preview-ticket';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { createClient } from '@/lib/supabase/server';
import { upstreamAuthorizationBindings } from '@/schemas/builder-upstream-oauth';
import {
  experiencePreviewInput,
  experiencePreviewStatusInput,
} from '@/schemas/experience-preview';
import {
  previewGrantRow,
  previewLaunchResponse,
} from '@/schemas/experience-preview-ticket';
import { getBuilderOnboardingConfig } from '../onboarding-config';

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
// The pilot-only process flag is forbidden on the apex. Use the same
// dedicated OAuth bindings as apex consent and fail closed if disabled.
function pilotBindings() {
  return upstreamAuthorizationBindings.safeParse({
    clientId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID,
    ownerId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID,
  }).data;
}
function trusted(req: NextRequest) {
  return (
    !!pilotBindings() &&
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

// Only a signed, exact-build ticket leaves the apex. The pilot must
// independently resolve its linked user and the same live grant.
async function ownerRequest(
  req: NextRequest,
  method: 'GET' | 'POST',
  retryUntil = 0
): Promise<Response> {
  if (!trusted(req)) return denied();
  try {
    const pilot = pilotBindings();
    const enrollment = getBuilderOnboardingConfig();
    if (!pilot || !enrollment) return unavailable(403);
    const client = await createClient();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return unavailable(401);
    if (
      data.user.id !== pilot.ownerId &&
      (!data.user.email_confirmed_at ||
        (process.env.BACI_BUILDER_SELF_SERVICE !== 'true' &&
          data.user.email?.trim().toLowerCase() !== enrollment.email))
    )
      return unavailable(403);
    const selection =
      method === 'GET' ? readSelection(req) : await launchSelection(req);
    if (selection instanceof Response) return selection;
    const { merchantId, operation } = selection;
    const merchant = await getMerchantForApiRequest(client, data.user.id, {
      requestedMerchantId: merchantId,
    });
    if (!merchant?.staffAccess.isOwner || merchant.merchantId !== merchantId)
      return unavailable(403);
    if ('bindingId' in operation) {
      // Only repeat a failed, read-only binding probe. Reauthorize from
      // scratch and never replay a launch or override an inactive result.
      const transient = (status: number) =>
        method === 'GET' &&
        [0, 502, 503, 504].includes(status) &&
        !req.signal.aborted &&
        Date.now() < retryUntil;
      const owned = await client
        .from('experience_preview_bindings')
        .select('id')
        .eq('merchant_id', merchantId)
        .eq('actor_user_id', data.user.id)
        .eq('id', operation.bindingId)
        .maybeSingle();
      if (owned.error && transient(owned.status))
        return ownerRequest(req, 'GET');
      if (owned.error || !owned.data) return unavailable(403);
      const active = await client.rpc('experience_preview_binding_active', {
        p_binding: operation.bindingId,
      });
      if (active.error && transient(active.status))
        return ownerRequest(req, 'GET');
      return Response.json(
        { active: !active.error && active.data === true },
        { headers: cors }
      );
    }
    const previous = req.cookies.get(csrfCookie)?.value;
    const issued =
      previous && /^\d{13}\.[0-9a-f-]{36}$/.test(previous)
        ? Number(previous.slice(0, 13))
        : 0;
    const age = Date.now() - issued;
    const valid = previous && age >= 0 && age < 600000;
    if (method === 'POST' && !valid) return unavailable(403);
    const nonce = valid ? previous : `${Date.now()}.${crypto.randomUUID()}`;
    const csrf = createHmac('sha256', enrollment.key)
      .update(
        JSON.stringify([
          'baci/preview-csrf/v2',
          nonce,
          data.user.id,
          merchantId,
          operation.buildId,
          operation.routeId ?? null,
        ])
      )
      .digest('hex');
    if (method === 'POST') {
      const proof = req.headers.get('x-preview-csrf') ?? '';
      if (
        !/^[0-9a-f]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(csrf))
      )
        return unavailable(403);
    }
    const build = await client
      .from('experience_builds')
      .select('build_digest,experience_jobs!inner(connection_id,grant_version)')
      .eq('merchant_id', merchantId)
      .eq('id', operation.buildId)
      .maybeSingle();
    const selected = previewGrantRow.safeParse(build.data).data;
    const job = selected?.experience_jobs;
    if (build.error || !job) return unavailable(403);
    // The enrollment address only gates the session probe. The signed-in
    // owner must hold this build's exact linked grant before ticket issuance.
    const grant = await client.rpc('experience_require_owner', {
      p_merchant: merchantId,
      p_connection: job.connection_id,
      p_version: job.grant_version,
    });
    if (grant.error || grant.data !== true) return unavailable(403);
    if (method === 'GET') {
      const response = NextResponse.json({ csrf }, { headers: cors });
      if (!valid)
        response.cookies.set(csrfCookie, nonce, {
          httpOnly: true,
          secure: true,
          path: '/',
          sameSite: 'strict',
          maxAge: 600,
        });
      return response;
    }
    const ticket = issuePreviewTicket(
      enrollment.key,
      {
        actorUserId: data.user.id,
        connectionId: job.connection_id,
        grantVersion: job.grant_version,
      },
      operation
    );
    const upstream = await fetch(previewUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(60000)]),
      headers: {
        Authorization: `Bearer ${ticket}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(operation),
    });
    if (!upstream.ok) {
      if (upstream.status >= 500 || upstream.status === 408)
        return unavailable(503);
      if (upstream.status === 429 || upstream.status === 401)
        return unavailable(upstream.status);
      return unavailable(403);
    }
    const payload = await readBoundedJsonBody(upstream, 2 * 1024 * 1024);
    const launch = payload.ok
      ? previewLaunchResponse.safeParse(payload.body).data
      : null;
    if (
      !launch ||
      launch.merchantId !== merchantId ||
      launch.buildId !== operation.buildId ||
      launch.expiresAt > Date.now() + 605000 ||
      launch.buildDigest !== selected?.build_digest ||
      launch.expiresAt <= Date.now()
    )
      return unavailable(502);
    return Response.json(launch, { headers: cors });
  } catch {
    return unavailable(503);
  }
}
function readSelection(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  if (!query.has('bindingId')) {
    const probe = experiencePreviewInput.safeParse(Object.fromEntries(query));
    return probe.success
      ? { merchantId: probe.data.merchantId, operation: probe.data }
      : unavailable(400);
  }
  const parsed = experiencePreviewStatusInput.safeParse(
    Object.fromEntries(query)
  );
  return parsed.success
    ? { merchantId: parsed.data.merchantId, operation: parsed.data }
    : unavailable(400);
}
async function launchSelection(req: NextRequest) {
  const csrf = req.cookies.get(csrfCookie)?.value;
  if (
    !csrf ||
    !req.headers.has('x-preview-csrf') ||
    req.headers.get('content-type') !== 'application/json'
  )
    return unavailable(403);
  const body = await readBoundedJsonBody(req, 4096);
  const parsed = body.ok ? experiencePreviewInput.safeParse(body.body) : null;
  if (!parsed?.success) return unavailable(400);
  return { merchantId: parsed.data.merchantId, operation: parsed.data };
}
export function GET(req: NextRequest) {
  return ownerRequest(req, 'GET', Date.now() + 1500);
}
export function POST(req: NextRequest) {
  return ownerRequest(req, 'POST');
}
