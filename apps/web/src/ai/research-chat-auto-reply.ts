import 'server-only';
import type { createChatAutoReplyBudget } from '@/ai/create-chat-auto-reply-budget';
import {
  type findNamedEkaetteProduct,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import type { ChatAutoReply } from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyResult } from './types/chat-auto-reply-result';

export async function researchChatAutoReply({
  budget,
  modelId,
  namedProduct,
  object,
  shoppingEnabled,
  hasSpecs,
}: {
  budget: ReturnType<typeof createChatAutoReplyBudget>;
  modelId: string;
  namedProduct: ReturnType<typeof findNamedEkaetteProduct> | undefined;
  object: Pick<ChatAutoReply, 'intent' | 'needsHuman' | 'researchTopic'>;
  shoppingEnabled: boolean;
  hasSpecs: boolean;
}): Promise<ChatAutoReplyResult | undefined> {
  const researchTopic = object.researchTopic;
  if (
    shoppingEnabled &&
    namedProduct &&
    object.intent === 'details' &&
    !object.needsHuman &&
    researchTopic &&
    !hasSpecs
  ) {
    const spec = await budget
      .request((abortSignal) =>
        researchEkaetteProductSpecs({
          model: modelId,
          topic: researchTopic,
          product: namedProduct,
          abortSignal,
        })
      )
      .catch(() => null);
    if (spec) {
      return {
        ok: true,
        reply: {
          reply: `${spec.summary}\nSource: ${spec.source}`,
          confidence: 0.9,
          needsHuman: false,
          intent: 'details',
        },
        specHighlights: [spec],
      };
    }
  }
}
