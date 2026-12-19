import type { NextRequest } from 'next/server';
import { directAdmin, unavailable } from '@/lib/chatwoot/direct-admin';
import { isDirectThread } from '@/lib/chatwoot/direct-inbox';
import { readOptionalMerchantInboxJsonBody } from '@/lib/chatwoot/merchant-inbox-body';
import { markMerchantInboxConversationRead } from '@/lib/chatwoot/merchant-inbox-extra-client';
import { scheduleMerchantInboxRealtimeNotify } from '@/lib/chatwoot/merchant-inbox-realtime';
import {
  merchantInboxError,
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  merchantInboxConversationIdSchema,
  merchantInboxReadSchema,
} from '@/schemas/merchant-inbox';

/** Marks a bound conversation as seen by the merchant so unread counts clear. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ conversationId: string }> }
) {
  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) return merchantInboxError(403, 'Forbidden', 'forbidden');

  const resolved = await resolveMerchantInboxRequest(request, 'edit', true);
  if (!resolved.ok) return resolved.response;

  const { conversationId: rawConversationId } = await context.params;
  const conversationId =
    merchantInboxConversationIdSchema.safeParse(rawConversationId);
  if (!conversationId.success) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }

  const rawBody = await readOptionalMerchantInboxJsonBody(request);
  if (!rawBody.ok) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }
  const parsed = merchantInboxReadSchema.safeParse(rawBody.body);
  if (!parsed.success) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }
  if (isDirectThread(conversationId.data))
    return directAdmin(resolved.merchantId, conversationId.data, 'read', {
      readReceipt: parsed.data?.ownershipToken,
    });
  if (!resolved.binding) return unavailable();
  const ownershipToken = parsed.data?.ownershipToken;

  const result = await markMerchantInboxConversationRead(resolved.binding, {
    conversationId: conversationId.data,
    ...(ownershipToken ? { ownershipToken } : {}),
  });
  if (!result.ok) {
    return result.code === 'not_found'
      ? merchantInboxError(404, 'Conversation not found', 'not_found')
      : merchantInboxError(
          503,
          'Messages are temporarily unavailable',
          'temporarily_unavailable'
        );
  }
  scheduleMerchantInboxRealtimeNotify({
    merchantId: resolved.merchantId,
    conversationId: conversationId.data,
    kind: 'update',
  });
  return merchantInboxJson({ ok: true });
}
