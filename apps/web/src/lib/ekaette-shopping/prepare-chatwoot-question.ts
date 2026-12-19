import type { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';
import { pendingContact } from './pending-contact';
import { spendingAnswer } from './read-shopping-amounts';
import 'server-only';
import type { ChatAutoReplyResult } from '@/ai/chat-auto-reply';
import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';

export async function prepareChatwootQuestion(
  input: {
    currencyCode?: string;
    question: string;
    history: readonly ChatAutoReplyTurn[];
  },
  checkoutEnabled: boolean,
  openAIProvider:
    | ReturnType<typeof getOgabasseyPreferredProviders>[number]
    | undefined,
  overallTimeoutMs: number
): Promise<
  | ChatAutoReplyResult
  | {
      receiptOnly?: true;
      shoppingQuestion: string;
      history: readonly ChatAutoReplyTurn[];
    }
> {
  const lastAssistantTurn = input.history.at(-1);
  const awaitingCheckoutName =
    lastAssistantTurn?.role === 'assistant' &&
    lastAssistantTurn.checkoutNameRequested === true;

  if (awaitingCheckoutName) {
    if (
      !openAIProvider ||
      !checkoutEnabled ||
      /@|(?:\d[\s().+-]*){7}/u.test(input.question)
    )
      return { ok: false, reason: 'unavailable' };
    const extracted = await orchestrateEkaetteTurn({
      kind: 'name',
      openAIProvider,
      question: input.question,
      overallTimeoutMs,
    });
    if (extracted)
      return lastAssistantTurn.shoppingState && !extracted.reply.needsHuman
        ? { ...extracted, shoppingState: lastAssistantTurn.shoppingState }
        : extracted;
  }
  // A pasted address is never part of a catalog query or a model prompt.
  const shoppingQuestion = input.question
    .split(/\s+/u)
    .filter((word) => !word.includes('@'))
    .join(' ')
    .trim();
  if (
    !shoppingQuestion ||
    (!awaitingCheckoutName && pendingContact(input.history))
  )
    return { ok: false, reason: 'unavailable' };
  if (
    classifyOgabasseyChatTurn({ role: 'user', content: shoppingQuestion })
      .currentPersonal
  ) {
    // A seven-digit amount and a personal identifier can look identical.
    // Only the local orchestrator can verify the prompt and consume it.
    if (
      !awaitingCheckoutName &&
      lastAssistantTurn?.role === 'assistant' &&
      lastAssistantTurn.shoppingState?.checkpoint &&
      input.currencyCode &&
      spendingAnswer(input.question, input.currencyCode)
    ) {
      return {
        receiptOnly: true,
        shoppingQuestion: input.question,
        history: input.history,
      };
    }
    return { ok: false, reason: 'unavailable' };
  }
  return {
    shoppingQuestion,
    history: awaitingCheckoutName
      ? [
          {
            role: 'assistant',
            content: '',
            shoppingState: lastAssistantTurn?.shoppingState,
          },
        ]
      : input.history,
  };
}
