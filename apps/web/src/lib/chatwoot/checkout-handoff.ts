import 'server-only';
import { transferToStaff } from './chat-auto-reply';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
// Called only with the server-loaded cart binding and verified conversation.
export function handOverCheckout(
  binding: ChatAutoReplyBinding,
  scope: { merchantId: string; inboxId: number; origin: string },
  conversationId: number
) {
  if (
    binding.merchantId !== scope.merchantId ||
    binding.inboxId !== scope.inboxId ||
    binding.apiOrigin !== scope.origin
  )
    return Promise.resolve('skipped' as const);
  return transferToStaff(
    binding,
    conversationId,
    'the shopper requested staff during checkout',
    `chat-checkout-${binding.accountId}-${conversationId}`
  );
}
