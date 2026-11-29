import 'server-only';

import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { SANTA_CHAT_RULES } from '@/ai/chat-santa-chat-rules';
import { verifySantaAnswer } from '@/ai/chat-santa-offers';
import { generateTextWithChain } from '@/ai/generate-text-with-chain';
import { sanitizePromptInput } from '@/ai/provider';
import { getCachedSantaProductList } from '@/ai/santa-data';
import { listedProductNamedIn } from '@/ai/santa-listed-products';
import {
  generateSantaPrompt,
  SANTA_CATALOG_TIMEOUT_MS,
} from '@/ai/santa-system-instruction';
import {
  decideSantaWishReply,
  type SantaWishReply,
} from '@/ai/santa-wish-handover';
import { withTimeout } from '@/app/api/chat/route-helpers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  CHAT_AUTO_REPLY_MAX_LENGTH,
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
} from '@/schemas/chat-auto-reply';

const WISH_TIMEOUT_MS = 15_000;
const LIST_TIMEOUT_MS = 1_500;

/** The names Santa's catalog lists; none when it cannot be read in time. */
async function loadListedNames(
  tenant: AgenticChatTenant,
  timeoutMs: number
): Promise<string[]> {
  try {
    const listed = await withTimeout(
      getCachedSantaProductList(
        tenant.merchantId,
        tenant.priceNegotiationEnabled
      ),
      Math.min(LIST_TIMEOUT_MS, timeoutMs),
      'Santa product list timed out'
    );
    return listed.map((product) => product.name);
  } catch {
    return [];
  }
}

/**
 * Answers a Santa wish as Santa. Prices Santa grants are verified by the
 * store, and Santa's words are checked, before they can reach the customer;
 * a reply that fails goes to a person instead. Analytics is best-effort.
 */
export async function answerSantaWish(input: {
  tenant: AgenticChatTenant;
  conversationId: number;
  question: string;
  history: readonly ChatAutoReplyTurn[];
  /** False or missing when the earlier chat could not be read in full. */
  historyComplete?: boolean;
  deadlineMs?: number;
}): Promise<SantaWishReply> {
  const clean = (text: string) =>
    sanitizePromptInput(text, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH).value;
  const deadline = input.deadlineMs ?? Date.now() + WISH_TIMEOUT_MS;
  const catalogBudget = Math.min(
    SANTA_CATALOG_TIMEOUT_MS,
    Math.max(1_000, deadline - Date.now())
  );
  const system = `${await generateSantaPrompt(input.tenant, catalogBudget)}\n\n${SANTA_CHAT_RULES}`;
  const remaining = deadline - Date.now();
  if (remaining < 1_000) {
    throw new Error('Santa wish deadline exceeded');
  }
  const overallTimeoutMs = Math.min(WISH_TIMEOUT_MS, remaining);
  const listed = loadListedNames(input.tenant, remaining);
  const { text } = await generateTextWithChain({
    system,
    messages: [
      ...input.history.map((turn) => ({
        role: turn.role,
        content: clean(turn.content),
      })),
      { role: 'user' as const, content: clean(input.question) },
    ],
    temperature: 0.5,
    maxOutputTokens: 600,
    perProviderTimeoutMs: Math.min(10_000, overallTimeoutMs),
    overallTimeoutMs,
  });
  const verified = await verifySantaAnswer({
    text,
    merchantId: input.tenant.merchantId,
    priceNegotiationEnabled: input.tenant.priceNegotiationEnabled,
    currency: input.tenant.currencyCode,
    timeoutMs: Math.max(1_000, deadline - Date.now()),
  });
  const catalogNames = await listed;
  // Santa rightly writes no ACTION line for a low offer: the team still needs
  // to know which product the shopper's message was about.
  const productHint =
    verified.productHint ??
    (verified.offers.length
      ? undefined
      : listedProductNamedIn(input.question, catalogNames));
  // Santa's words are judged here; unchecked words never reach the shopper.
  const decided = decideSantaWishReply({
    verified: { ...verified, ...(productHint ? { productHint } : {}) },
    catalogNames,
    shopperMessages: [
      ...input.history
        .filter((turn) => turn.role === 'user')
        .map((turn) => turn.content),
      input.question,
    ],
    // Unknown unless the caller read the whole chat.
    historyComplete: input.historyComplete === true,
    currency: input.tenant.currencyCode,
  });
  return {
    ...decided,
    reply: decided.reply.slice(0, CHAT_AUTO_REPLY_MAX_LENGTH),
  };
}
