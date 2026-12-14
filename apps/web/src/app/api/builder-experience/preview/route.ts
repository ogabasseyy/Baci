import type { NextRequest } from 'next/server';
import { BUILDER_PILOT_MCP_ORIGIN } from '@/lib/builder-connector/resource';
import { checkCsrfProtection } from '@/lib/csrf';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { requireExperienceOwner } from '@/lib/experience/authorization';
import { getExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { createScopedClient } from '@/lib/supabase/scoped';
import { createClient } from '@/lib/supabase/server';
import {
  experiencePreviewInput,
  experiencePreviewStatusInput,
} from '@/schemas/experience-preview';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
export async function GET(request?: NextRequest) {
  try {
    // Status is cookie-only. Never let mixed credentials silently select a
    // different account. A preview ticket is valid only for the launch POST.
    if (request?.headers.has('authorization')) throw Error('UNAUTHORIZED');
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw Error('UNAUTHORIZED');
    const parsed = experiencePreviewStatusInput.safeParse(
      request ? Object.fromEntries(request.nextUrl.searchParams) : {}
    );
    if (!parsed.success)
      return Response.json(
        { error: 'Use an authenticated POST to launch.' },
        { status: 405, headers }
      );

    const runtime = getExperienceOwnerRuntime();
    if (
      process.env.BUILDER_PRIVATE_PILOT === '1' &&
      !runtime?.assertPreviewScope
    ) {
      return Response.json({ active: false }, { status: 503, headers });
    }
    await runtime?.assertPreviewScope?.(parsed.data.merchantId, data.user.id);
    const merchant = await getMerchantForApiRequest(supabase, data.user.id, {
      requestedMerchantId: parsed.data.merchantId,
    });
    if (
      !merchant?.staffAccess.isOwner ||
      merchant.merchantId !== parsed.data.merchantId
    )
      throw Error('FORBIDDEN');
    const ctx = await requireExperienceOwner({
      supabase,
      merchantId: merchant.merchantId,
    });
    const owned = await ctx.supabase
      .from('experience_preview_bindings')
      .select('id')
      .eq('merchant_id', ctx.merchantId)
      .eq('actor_user_id', ctx.actorUserId)
      .eq('id', parsed.data.bindingId)
      .maybeSingle();
    if (owned.error || !owned.data) throw Error('NOT_FOUND');
    const active = await ctx.supabase.rpc('experience_preview_binding_active', {
      p_binding: parsed.data.bindingId,
    });
    return Response.json(
      { active: !active.error && active.data === true },
      { headers }
    );
  } catch {
    return Response.json({ active: false }, { status: 403, headers });
  }
}
export async function POST(request: NextRequest) {
  const ticketed = request.headers.has('authorization');
  const unauthorized = () =>
    Response.json({ error: 'Sign in to preview.' }, { status: 401, headers });
  if (
    ticketed &&
    (process.env.BUILDER_PRIVATE_PILOT !== '1' ||
      request.nextUrl.origin !== BUILDER_PILOT_MCP_ORIGIN ||
      request.headers.has('origin') ||
      request.headers.has('cookie'))
  )
    return unauthorized();
  const session = ticketed ? null : await createClient();
  const user = session ? await session.auth.getUser() : null;
  if (!ticketed && (user?.error || !user?.data.user)) return unauthorized();
  const runtime = getExperienceOwnerRuntime();
  if (
    !runtime ||
    (process.env.BUILDER_PRIVATE_PILOT === '1' && !runtime.assertPreviewScope)
  )
    return Response.json(
      { error: 'Private preview is not installed.' },
      { status: 503, headers }
    );
  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid)
    return Response.json({ error: 'Forbidden' }, { status: 403, headers });
  const body = await readBoundedJsonBody(request, 4096);
  const parsed = body.ok ? experiencePreviewInput.safeParse(body.body) : null;
  if (!parsed?.success)
    return Response.json(
      { error: 'Invalid preview request.' },
      { status: 400, headers }
    );
  try {
    const ticket = /^Bearer ([^\s,]+)$/.exec(
      request.headers.get('authorization') ?? ''
    )?.[1];
    const grant =
      ticketed && ticket
        ? await runtime.redeemPreviewTicket?.(ticket, parsed.data)
        : undefined;
    if (ticketed && !grant) return unauthorized();
    const supabase = grant ? createScopedClient(grant.token) : session;
    if (!supabase) return unauthorized();
    const auth = grant ? await supabase.auth.getUser(grant.token) : user;
    if (!auth) return unauthorized();
    const { data, error } = auth;
    if (
      error ||
      !data.user ||
      (grant && grant.identity.actorUserId !== data.user.id)
    )
      return unauthorized();
    await runtime.assertPreviewScope?.(parsed.data.merchantId, data.user.id);
    const merchant = await getMerchantForApiRequest(supabase, data.user.id, {
      requestedMerchantId: parsed.data.merchantId,
    });
    if (
      !merchant?.staffAccess.isOwner ||
      merchant.merchantId !== parsed.data.merchantId
    )
      throw Error('FORBIDDEN');
    return Response.json(
      await runtime.createPreviewLaunch(
        {
          supabase,
          merchantId: merchant.merchantId,
          requestOrigin: request.nextUrl.origin,
          ...(grant ? { identity: grant.identity } : {}),
        },
        parsed.data
      ),
      { headers }
    );
  } catch (error) {
    if (
      ticketed &&
      error instanceof Error &&
      (error.message === 'PREVIEW_WARMING' || error.message === 'PREVIEW_BUSY')
    )
      return Response.json(
        { error: 'Retry preview shortly.' },
        { status: 503, headers }
      );
    return Response.json(
      { error: 'Preview unavailable.' },
      { status: 403, headers }
    );
  }
}
