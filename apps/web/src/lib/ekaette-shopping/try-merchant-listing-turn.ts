import 'server-only';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { resolveCatalogCategory } from '@/app/api/chat/fast-catalog-language';
import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import { lookupIdentity } from '@/app/api/chat/recover-merchant-lookup';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { categories } from './catalogue-operands';
import { merchantListingDecision } from './merchant-listing-decision';
import { privateAdvice } from './private-interpretation';
import { turnBoundary } from './public-shopping-scope';
import { shoppingCheckpoint } from './shopping-checkpoint';
import type { ShoppingReply } from './shopping-reply';

// Web, iOS and Chatwoot call the same merchant connector. A typed
// interpretation is a prerequisite. The connector cannot interpret a
// checkout response or authorize a payment or handoff.
export async function tryMerchantListingTurn(input: {
  tenant: AgenticChatTenant;
  signal: AbortSignal;
  messages: readonly OgabasseyChatTurn[];
  checkpoint?: string | null;
  conversationId?: number;
}): Promise<ShoppingReply | undefined> {
  const { tenant, messages, signal, conversationId } = input;
  const current = messages.at(-1);
  if (
    !process.env.EKAETTE_PRIVATE_SIGNING_KEY ||
    signal.aborted ||
    current?.role !== 'user' ||
    turnBoundary(messages) !== 'conversation'
  )
    return;
  const family = resolveCatalogCategory(current.content, categories)?.slug;
  if (family && family !== 'laptops' && family !== 'tablets') return;
  if (!family && !input.checkpoint) return;
  const store = shoppingCheckpoint(tenant.merchantId, conversationId);
  const previous = messages.at(-2);
  const prior = await store.read(
    input.checkpoint ?? undefined,
    previous?.role === 'assistant' ? previous.content : ''
  );
  if (!family && !prior?.catalogue) return;
  if (signal.aborted || prior?.coaching?.missingDecisionInput === 'budget')
    return;
  const advice = await privateAdvice(
    tenant.merchantId,
    messages,
    signal,
    prior
  );
  if (!advice) return;
  const content =
    conversationId === undefined && previous?.role === 'assistant'
      ? previous.content
      : undefined;
  const focus = content
    ? readOgabasseyChatCardContext(content)?.focus
    : undefined;
  // Use the same product address as a standalone card lookup. Retain
  // the comparison order when a selected card is requested without a number.
  const identity =
    focus &&
    !advice.subject &&
    (advice.action === 'price' || advice.action === 'stock')
      ? lookupIdentity(current.content, tenant.currencyCode, content)
      : undefined;
  const focusIndex =
    focus && identity?.productId === focus.id && !identity.refinements
      ? prior?.catalogue?.slots.findIndex(
          (slot) => slot?.productId === focus.id
        )
      : undefined;
  const turn = await merchantListingDecision({
    tenant,
    advice,
    signal,
    text: current.content,
    focus,
    focusIndex:
      focusIndex !== undefined && focusIndex >= 0 ? focusIndex : undefined,
    prior,
  });
  if (!turn || signal.aborted) return;
  const checkpoint = turn.state
    ? await store.write(turn.state, turn.reply.text)
    : undefined;
  return { ...turn, checkpoint };
}
