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
// Never fall back to ambient cookies when an Authorization header was supplied.
// getUser() on the scoped client verifies the same bearer used by all RLS calls.
async function previewClient(request?: NextRequest) {
  if (!request?.headers.has('authorization'))
    return { supabase: await createClient(), token: undefined };
  const token = /^Bearer ([^\s,]+)$/.exec(
    request.headers.get('authorization') ?? ''
  )?.[1];
  if (
    process.env.BUILDER_PRIVATE_PILOT !== '1' ||
    request.nextUrl.origin !== BUILDER_PILOT_MCP_ORIGIN ||
    request.headers.has('origin') ||
    request.headers.has('cookie') ||
    !token
  )
    return null;
  return { supabase: createScopedClient(token), token };
}
export async function GET(request?: NextRequest) {
  try {
    const client = await previewClient(request);
    if (!client) throw Error('UNAUTHORIZED');
    const { supabase, token } = client;
    const { data, error } = await supabase.auth.getUser(token);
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
  const client = await previewClient(request);
  if (!client)
    return Response.json(
      { error: 'Sign in to preview.' },
      { status: 401, headers }
    );
  const { supabase, token } = client;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user)
    return Response.json(
      { error: 'Sign in to preview.' },
      { status: 401, headers }
    );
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
        },
        parsed.data
      ),
      { headers }
    );
  } catch {
    return Response.json(
      { error: 'Preview unavailable.' },
      { status: 403, headers }
    );
  }
}
