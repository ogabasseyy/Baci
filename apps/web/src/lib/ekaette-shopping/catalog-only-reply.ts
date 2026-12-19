import 'server-only';
import type {
  ChatAutoReplyResult,
  generateChatAutoReply,
} from '@/ai/chat-auto-reply';
import type { createChatAutoReplyBudget } from '@/ai/create-chat-auto-reply-budget';
import { resolveCatalogTenant } from './catalog-tenant';
import { prepareChatwootQuestion } from './prepare-chatwoot-question';
import { tryChatwootPhoneShopping } from './try-chatwoot-phone-shopping';

// Only a verified inbox binding reaches generateChatAutoReply. A different
// storefront must never reuse the configured shop's commerce tools.
export async function catalogOnlyReply(
  input: Parameters<typeof generateChatAutoReply>[0],
  budget: ReturnType<typeof createChatAutoReplyBudget>
): Promise<ChatAutoReplyResult> {
  const unavailable = { ok: false, reason: 'unavailable' } as const;
  const tenant = await budget.lookup(
    resolveCatalogTenant({
      inboxMerchantId: input.merchantId,
    })
  );
  if (!tenant) return unavailable;
  const prepared = await prepareChatwootQuestion(
    { ...input, currencyCode: tenant.currencyCode },
    false,
    undefined,
    0
  );
  if ('ok' in prepared) return unavailable;
  const answer = await tryChatwootPhoneShopping({
    tenant,
    history: prepared.history,
    question: prepared.shoppingQuestion,
    conversationId: input.conversationId,
    deadlineMs: budget.phoneDeadline,
    channelAllowsInterpretation: !prepared.receiptOnly,
    viewOnly: true,
    checkoutEnabled: false,
  });
  if (!answer) return unavailable;
  return answer.ok && answer.cards?.length
    ? { ...answer, storeSlug: tenant.merchantSlug }
    : answer;
}
