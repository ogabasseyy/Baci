import type { NextRequest } from 'next/server';
import { unavailable } from '@/lib/chatwoot/direct-admin';
import { directConfigured, directInbox } from '@/lib/chatwoot/direct-inbox';
import { getMerchantInboxWaitingCount } from '@/lib/chatwoot/merchant-inbox-extra-client';
import {
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';

/** Lightweight count of customer conversations waiting on a merchant reply. */
export async function GET(request: NextRequest) {
  const resolved = await resolveMerchantInboxRequest(request, 'view', true);
  if (!resolved.ok) return resolved.response;

  const [direct, external] = await Promise.all([
    directInbox(resolved.merchantId, { op: 'count' }),
    resolved.binding
      ? getMerchantInboxWaitingCount(resolved.binding).catch(() => null)
      : null,
  ]);
  if (!external?.ok && !direct) return unavailable();
  return merchantInboxJson({
    count: (direct?.count ?? 0) + (external?.ok ? external.count : 0),
    hasMore:
      (external?.ok ? external.hasMore : !!resolved.binding) ||
      (!direct && directConfigured()),
  });
}
