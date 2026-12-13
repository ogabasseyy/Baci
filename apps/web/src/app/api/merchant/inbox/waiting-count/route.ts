import type { NextRequest } from 'next/server';
import { getMerchantInboxWaitingCount } from '@/lib/chatwoot/merchant-inbox-extra-client';
import {
  merchantInboxError,
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';

/** Lightweight count of customer conversations waiting on a merchant reply. */
export async function GET(request: NextRequest) {
  const resolved = await resolveMerchantInboxRequest(request, 'view');
  if (!resolved.ok) return resolved.response;

  const result = await getMerchantInboxWaitingCount(resolved.binding);
  if (!result.ok) {
    return merchantInboxError(
      503,
      'Messages are temporarily unavailable',
      'temporarily_unavailable'
    );
  }
  return merchantInboxJson({
    count: result.count,
    hasMore: result.hasMore,
  });
}
