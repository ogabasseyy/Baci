import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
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
  // One prompt can elicit multiple messages, including corrections.
  const origin = transcript.findLastIndex((t) => t.role === 'assistant');
  const exchange = origin < 0 ? transcript : transcript.slice(origin);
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
    exchange.length > messages.length && current?.role === 'user'
      ? exchange
      : messages;
  return { isolated, messages, admissionMessages, exchange };
}

// Only the authorized workflow handler may see this window. Contiguous
// prompts and their replies form a single exchange. An intervening answer
// ends the exchange even if a new checkout starts in the same transcript.
export function activeWorkflowMessages(source: OgabasseyChatTurn[]) {
  const turns = source.filter((t) => t.role !== 'system');
  let start = turns.length;
  let cursor = turns.length;
  while (cursor > 0) {
    while (cursor > 0 && turns[cursor - 1]?.role === 'user') cursor--;
    const prompt = turns[cursor - 1];
    if (prompt?.role !== 'assistant') break;
    const classification = classifyOgabasseyChatTurn(prompt);
    if (
      !classification.collectsContact &&
      !(classification.sensitiveContext && prompt.content.includes('?'))
    )
      break;
    start = --cursor;
  }
  if (start === turns.length) return shoppingTurnContext(source).messages;
  const request = turns[start - 1];
  if (
    request?.role === 'user' &&
    classifyOgabasseyChatTurn(request).currentCommerce
  )
    start--;
  return turns.slice(start);
}
