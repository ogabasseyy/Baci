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
  // A checkout response can be a bare name with no detectable PII markers.
  // Remove that response along with the prompt when resuming shopping.
  const prompt = conversation[boundary];
  const answered =
    prompt &&
    classifyOgabasseyChatTurn(prompt).collectsContact &&
    conversation[boundary + 1]?.role === 'user' &&
    boundary + 1 < conversation.length - 1;
  return conversation.slice(boundary + (answered ? 2 : 1));
}
