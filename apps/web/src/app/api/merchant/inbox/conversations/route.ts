import type { NextRequest } from 'next/server';
import { unavailable } from '@/lib/chatwoot/direct-admin';
import { directConfigured, directInbox } from '@/lib/chatwoot/direct-inbox';
import { listConversationsWithCustomers } from '@/lib/chatwoot/merchant-inbox-list-with-customers';
import {
  merchantInboxError,
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';
import { merchantInboxListQuerySchema } from '@/schemas/merchant-inbox';

/** Lists the signed-in merchant's customer conversations. */
export async function GET(request: NextRequest) {
  // Authenticate first: an unauthenticated caller learns nothing about input.
  const resolved = await resolveMerchantInboxRequest(request, 'view', true);
  if (!resolved.ok) return resolved.response;

  const query = merchantInboxListQuerySchema.safeParse(
    Object.fromEntries(request.nextUrl.searchParams)
  );
  if (!query.success) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }

  const [direct, result] = await Promise.all([
    directInbox(resolved.merchantId, { op: 'list', ...query.data }),
    resolved.binding
      ? listConversationsWithCustomers({
          binding: resolved.binding,
          supabase: resolved.supabase,
          merchantId: resolved.merchantId,
          canViewOrders: resolved.canViewOrders,
          page: query.data.page,
          status: query.data.status,
          view: query.data.view,
        }).catch(() => null)
      : null,
  ]);
  if (!result?.ok && !direct) return unavailable();
  const local = direct?.conversations ?? [];
  const external = result?.ok ? result.conversations : [];
  const conversations = [...local.slice(0, 50), ...external].sort((a, b) =>
    (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')
  );
  const partial =
    resolved.binding && !result?.ok
      ? 'chatwoot'
      : !direct && directConfigured()
        ? 'direct'
        : undefined;
  if (partial && !conversations.length && !(result?.ok && result.hasMore))
    return unavailable();
  return merchantInboxJson({
    partial,
    conversations,
    hasMore: local.length > 50 || !!(result?.ok && result.hasMore),
    page: result?.ok ? result.page : query.data.page,
  });
}
