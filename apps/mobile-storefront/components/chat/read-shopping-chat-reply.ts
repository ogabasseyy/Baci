import {
  type StorefrontAgentUiEvent,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { readChatResponseText } from './read-chat-response';

export async function readShoppingChatReply(response: {
  headers: Pick<Headers, 'get'>;
  text: () => Promise<string>;
}): Promise<{ text: string; events: StorefrontAgentUiEvent[] }> {
  const text = await readChatResponseText(response);
  const mediaType = response.headers
    .get('content-type')
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (mediaType !== storefrontAgentUiContract.mediaType)
    return { text, events: [] };
  const { text: replyText, events } =
    storefrontAgentUiContract.responseSchema.parse(JSON.parse(text));
  return { text: replyText, events };
}
