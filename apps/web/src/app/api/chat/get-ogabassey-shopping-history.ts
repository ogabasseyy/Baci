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
  let start = boundary + 1;
  if (prompt && classifyOgabasseyChatTurn(prompt).collectsContact) {
    // Omit every earlier correction, preserving the current question.
    while (
      start < conversation.length - 1 &&
      conversation[start]?.role === 'user'
    )
      start++;
  }
  return conversation.slice(start);
}
