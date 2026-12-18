import type { sendInboxReply } from '@/lib/merchant-inbox-api';
export function sendNotificationReply(
  send: typeof sendInboxReply,
  conversationId: number,
  text: string,
  merchantId: string,
  messageId: unknown
) {
  if (
    conversationId >= 4_000_000_000_000 &&
    typeof messageId === 'number' &&
    Number.isSafeInteger(messageId) &&
    messageId > 0
  ) {
    return send(conversationId, text, merchantId, {
      ownershipToken: `direct:${conversationId}:${messageId}`,
    });
  }
  return send(conversationId, text, merchantId);
}
