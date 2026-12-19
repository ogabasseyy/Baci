import { randomUUID } from 'node:crypto';
import { directInbox } from './direct-inbox';
import { scheduleMerchantInboxRealtimeNotify } from './merchant-inbox-realtime';
import {
  merchantInboxError,
  merchantInboxJson,
} from './merchant-inbox-request';

export function unavailable() {
  return merchantInboxError(
    503,
    'Messages are temporarily unavailable',
    'temporarily_unavailable'
  );
}
export async function directAdmin(
  merchantId: string,
  id: number,
  op: 'thread' | 'read' | 'reply' | 'resolve',
  args?: {
    readReceipt?: string;
    ownershipToken?: string;
    before?: number;
    content?: string;
    clientMessageId?: string;
  }
) {
  if (
    op === 'reply' &&
    args?.content &&
    (args.content.includes('\0') || /[\ud800-\udfff]/u.test(args.content))
  )
    return merchantInboxError(400, 'Invalid message text', 'invalid_request');
  const result = await directInbox(merchantId, {
    id,
    op,
    before: args?.before,
    ...(op === 'read' || op === 'resolve'
      ? { readReceipt: args?.readReceipt }
      : {}),
    ...(op === 'reply'
      ? {
          readReceipt: args?.ownershipToken,
          messages: [{ content: args?.content }],
          clientMessageId: args?.clientMessageId ?? randomUUID(),
        }
      : {}),
  });
  if (result?.missing)
    return merchantInboxError(404, 'Conversation not found', 'not_found');
  if (result?.conversation && result.conversation.id !== id)
    return unavailable();
  if (op === 'resolve' && result?.stale)
    return merchantInboxError(
      409,
      'Read the latest message before closing this conversation.',
      'stale_conversation'
    );
  if (op === 'reply' && result?.closed)
    return merchantInboxError(410, 'Conversation is closed', 'closed');
  if (op === 'reply' && (!result?.conversation || !result.message))
    return merchantInboxError(
      502,
      'Reply delivery could not be confirmed',
      'delivery_unknown'
    );
  if (!result?.conversation) return unavailable();
  if (op === 'read' && result.conversation.unreadCount > 0)
    return merchantInboxError(
      409,
      'Refresh to read the newest message.',
      'stale_conversation'
    );
  if (op === 'thread') {
    const messages = result.messages ?? [];
    const hasOlder = messages.length === 100;
    const observed = messages.find(
      (m) => m.sender === 'customer' && m.id === result.customerWatermark
    );
    return merchantInboxJson({
      messages,
      conversation: result.conversation,
      // Both apps echo this opaque field on read. For a direct chat it
      // carries only the observed watermark, never authorization.
      ...(observed ? { ownershipToken: `direct:${id}:${observed.id}` } : {}),
      hasOlder,
      nextBefore: hasOlder ? messages[0].id : null,
    });
  }
  scheduleMerchantInboxRealtimeNotify({
    merchantId,
    conversationId: id,
    kind: op === 'reply' ? 'message' : 'update',
  });
  if (op === 'reply') return merchantInboxJson({ message: result.message });
  return merchantInboxJson(
    op === 'read' ? { ok: true } : { conversation: result.conversation }
  );
}
