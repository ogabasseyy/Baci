import type { NextRequest } from 'next/server';
import { issueMerchantInboxRealtimeToken } from '@/lib/chatwoot/merchant-inbox-realtime';
import {
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';

/**
 * Issues a short-lived (60s) HMAC-signed WebSocket ticket scoped to the
 * signed-in merchant's id for the Cloudflare Durable Object wakeup hub.
 * Returns `{ enabled: false }` when the realtime Worker is not configured.
 */
export async function GET(request: NextRequest) {
  const resolved = await resolveMerchantInboxRequest(request, 'view');
  if (!resolved.ok) return resolved.response;

  const ticket = issueMerchantInboxRealtimeToken(resolved.merchantId);
  if (!ticket) {
    return merchantInboxJson({ enabled: false });
  }
  return merchantInboxJson({
    enabled: true,
    wsUrl: ticket.wsUrl,
    token: ticket.token,
    expiresAt: ticket.expiresAt,
  });
}
