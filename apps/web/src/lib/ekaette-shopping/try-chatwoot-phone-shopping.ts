import 'server-only';

import type { ChatAutoReplyResult } from '@/ai/chat-auto-reply';
import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

export async function tryChatwootPhoneShopping(input: {
  tenant: AgenticChatTenant;
  history: readonly ChatAutoReplyTurn[];
  question: string;
  deadlineMs: number;
}): Promise<ChatAutoReplyResult | null> {
  if (input.tenant.merchantSlug !== 'ogabassey') return null;
  const left = input.deadlineMs - Date.now();
  if (left <= 0) return null;
  const prior = input.history.findLast(
    ({ role, productCard }) => role === 'assistant' && !productCard
  )?.shoppingState;
  const turn = await runPhoneShoppingTurn({
    tenant: input.tenant,
    messages: [...input.history, { role: 'user', content: input.question }],
    deadlineMs: input.deadlineMs,
    signal: AbortSignal.timeout(left),
    prior,
  }).catch(() => null);
  if (!turn) return null;
  if (turn.reply.catalogChecked === false)
    return { ok: false, reason: 'unavailable' };
  const cards = turn.reply.events
    .flatMap(({ products }) => products)
    .map((product) => ({
      name: product.name,
      slug: product.slug ?? product.id,
      imageUrl:
        product.imageUrl && /^https:\/\//i.test(product.imageUrl)
          ? product.imageUrl
          : undefined,
      productPath: getStorefrontProductHref(
        {
          id: product.id,
          slug: product.slug ?? undefined,
          name: product.name,
          category: product.category,
        },
        `/${input.tenant.merchantSlug}`
      ),
      brand: product.brand ?? undefined,
      currency: input.tenant.currencyCode,
      ...(!product.slug ? { storefrontOnly: true } : {}),
    }));
  return {
    ok: true,
    reply: {
      reply: turn.reply.text,
      confidence: 0.9,
      needsHuman: false,
      intent: cards.length > 1 ? 'recommend' : 'details',
    },
    ...(cards.length ? { cards } : {}),
    ...(turn.state ? { shoppingState: turn.state } : {}),
  };
}
