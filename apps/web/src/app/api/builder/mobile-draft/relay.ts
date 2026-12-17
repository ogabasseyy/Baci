import { BUILDER_PILOT_MCP_ORIGIN } from '@/lib/builder-connector/resource';
import type { ExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';

const offline = () =>
  Response.json(
    { error: 'Private preview is offline.' },
    { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
  );

/** The caller has authenticated the bearer and resolved ownership. The pilot
 * independently verifies both and applies its own scope before any capture. */
export async function relayMobileDraft(request: Request, input: object) {
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer [^\s,]+$/i.test(authorization))
    return offline();
  try {
    const response = await fetch(
      `${BUILDER_PILOT_MCP_ORIGIN}/api/builder/mobile-draft`,
      {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(150000)]),
      }
    );
    if (
      ![200, 400, 401, 403, 409, 422, 429].includes(response.status) ||
      response.headers.get('content-type')?.split(';')[0] !== 'application/json'
    ) {
      await response.body?.cancel();
      return offline();
    }
    return new Response(response.body, {
      status: response.status,
      headers: {
        'content-type': 'application/json',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return offline();
  }
}

export function mobileRelayPolicy(
  request: Request,
  input: { action: string; merchantId: string },
  runtime: ExperienceOwnerRuntime | undefined
) {
  const pilot =
    process.env.BUILDER_PRIVATE_PILOT === '1' ||
    request.headers.get('x-baci-mobile-pilot') === '1';
  const enabled =
    process.env.BACI_MOBILE_PREVIEW_MERCHANT_ID === input.merchantId;
  const eligible = ['inspect', 'save', 'preview'].includes(input.action);
  if (!pilot) return enabled && eligible && !runtime ? 'relay' : 'local';
  if (!enabled || !eligible)
    return Response.json(
      { error: 'Unavailable.' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
    );
  if (!runtime?.assertPreviewScope || !runtime.captureMobileDraft)
    return offline();
  return 'local';
}
