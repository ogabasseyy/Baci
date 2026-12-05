import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from './classify-ogabassey-chat-turn';
import { nonCatalogRequest } from './fast-catalog-language';
import { isIndependentTopic } from './is-ogabassey-independent-topic';

export function interruptsPhoneShoppingHistory(text: string) {
  return (
    isIndependentTopic(text) ||
    nonCatalogRequest.test(
      text.replace(/\bwarrant(?:y|ies)(?:\s+polic(?:y|ies))?\b/gi, '')
    )
  );
}

export function getOgabasseyShoppingHistory(messages: OgabasseyChatTurn[]) {
  const conversation = messages.filter((message) => message.role !== 'system');
  const boundary = conversation
    .slice(0, -1)
    .findLastIndex(
      (turn) => classifyOgabasseyChatTurn(turn).isolatesShoppingHistory
    );
  return conversation.slice(boundary + 1);
}
