import type { NextRequest } from 'next/server';
import { listContactPriorConversations } from '@/lib/chatwoot/merchant-inbox-extra-client';
import {
  merchantInboxError,
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';
import { merchantInboxConversationIdSchema } from '@/schemas/merchant-inbox';

/** Returns earlier conversations by the same contact inside this store's inbox. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ conversationId: string }> }
) {
  const resolved = await resolveMerchantInboxRequest(request, 'view');
  if (!resolved.ok) return resolved.response;

  const { conversationId: rawConversationId } = await context.params;
  const conversationId =
    merchantInboxConversationIdSchema.safeParse(rawConversationId);
  if (!conversationId.success) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }

  const result = await listContactPriorConversations(
    resolved.binding,
    conversationId.data
  );
  if (!result.ok) {
    return result.code === 'not_found'
      ? merchantInboxError(404, 'Conversation not found', 'not_found')
      : merchantInboxError(
          503,
          'Messages are temporarily unavailable',
          'temporarily_unavailable'
        );
  }
  return merchantInboxJson({ conversations: result.conversations });
}
