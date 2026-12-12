import 'server-only';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import { chatConversationOwnership } from './chat-conversation-ownership';
import type { ChatwootTenantBinding } from './commerce-context';

// Called only with the server-loaded cart binding and verified conversation.
export function handOverCheckout(
  binding: ChatAutoReplyBinding,
  {
    binding: store,
    state,
  }: { binding: ChatwootTenantBinding; state: ChatwootTenantBinding },
  conversationId: number,
  requestId: string = crypto.randomUUID()
) {
  // apiOrigin identifies the Chatwoot server. The session origin is the storefront.
  if (
    binding.merchantId !== store.merchantId ||
    binding.inboxId !== store.inboxId ||
    state.merchantId !== store.merchantId ||
    state.inboxId !== store.inboxId ||
    state.origin !== store.origin ||
    state.websiteToken !== store.websiteToken
  )
    return Promise.resolve('skipped' as const);
  return chatConversationOwnership.transferToStaff(
    binding,
    conversationId,
    'the shopper requested staff during checkout',
    // The bridge reuses the same UUID on transport retries. Older clients omit it.
    `checkout-${binding.accountId}-${conversationId}-${requestId}`
  );
}
