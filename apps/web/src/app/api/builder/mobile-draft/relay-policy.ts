import type { ExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';
import { offline } from './relay-offline';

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
