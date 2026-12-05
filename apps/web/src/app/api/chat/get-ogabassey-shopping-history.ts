import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from './classify-ogabassey-chat-turn';

export function getOgabasseyShoppingHistory<T extends OgabasseyChatTurn>(
  messages: readonly T[]
) {
  const conversation = messages.filter((message) => message.role !== 'system');
  const boundary = conversation
    .slice(0, -1)
    .findLastIndex(
      (turn) => classifyOgabasseyChatTurn(turn).isolatesShoppingHistory
    );
  return conversation.slice(boundary + 1);
}
