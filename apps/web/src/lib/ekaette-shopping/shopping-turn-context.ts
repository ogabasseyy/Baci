import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';

// The assistant prompt and the reply it solicits form one disclosure
// boundary. A reply to a private prompt cannot become historical shopping
// evidence just because the prompt has fallen outside the shopping window.
export function shoppingTurnContext(source: OgabasseyChatTurn[]) {
  const transcript = source.filter((t) => t.role !== 'system');
  const window = getOgabasseyShoppingHistory(transcript);
  const boundary = transcript.length - window.length;
  const isolated = boundary > 0 || source.length !== transcript.length;
  const current = transcript.at(-1);
  const preceding = transcript.at(-2);
  const exchange =
    preceding?.role === 'assistant'
      ? transcript.slice(-2)
      : transcript.slice(-1);
  let start = boundary;
  const prompt = transcript[boundary - 1];
  if (
    prompt?.role === 'assistant' &&
    (prompt.checkoutNameRequested || prompt.content.includes('?'))
  ) {
    while (start < transcript.length - 1 && transcript[start]?.role === 'user')
      start++;
  }
  if (isolated)
    while (start < transcript.length - 1 && transcript[start]?.role !== 'user')
      start++;
  const messages = transcript.slice(start);
  const admissionMessages =
    messages.length === 1 && current?.role === 'user' ? exchange : messages;
  return { isolated, messages, admissionMessages, exchange };
}
