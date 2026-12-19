import { type HumanChat, storefrontConversation } from '@baci/shared/storefront';
import { directChatEnabled } from '@/components/storefront/direct-chat-enabled';
import { readSantaMerchantSlug } from '@/components/storefront/santa-chat/read-santa-merchant-slug';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { MAX_CHAT_MESSAGES } from '@/schemas/agentic-chat-request';
import { checkpointSchema } from '@/schemas/ekaette-shopping-state';
import {
  storefrontAgentUiContract,
  type StorefrontAgentUiEvent,
} from '@/schemas/storefront-agent-ui-contract';
import { chatHistoryContent } from './chat-history-content';
import type { ChatMessage } from './types';

const OGABASSEY_CHAT_SESSION_STORAGE_KEY = 'ogabassey_chat_session_id';
const SHOPPING_STATE_HEADER = 'x-baci-shopping-state';

interface OgabasseyChatReply {
  action?: 'orders';
  events: StorefrontAgentUiEvent[];
  text: string;
  /** Server-attested tenant slug, when the response carried a valid one. */
  merchantSlug?: string;
  endsService?: boolean;
  shoppingState?: string;
}

function createChatSessionId(): string {
  if (globalThis.crypto?.randomUUID) {
    return `og_chat_${globalThis.crypto.randomUUID()}`;
  }

  return `og_chat_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function getOrCreateChatSessionId(): string {
  if (typeof window === 'undefined') return createChatSessionId();

  const storedSessionId = window.localStorage.getItem(
    OGABASSEY_CHAT_SESSION_STORAGE_KEY
  );
  if (storedSessionId) return storedSessionId;

  const sessionId = createChatSessionId();
  window.localStorage.setItem(OGABASSEY_CHAT_SESSION_STORAGE_KEY, sessionId);
  return sessionId;
}

async function readResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return response.text();

  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    void reader.cancel();
  }
}

/** Requests one chat turn and validates the optional generative-UI envelope. */
export async function requestOgabasseyChatReply(
  isSanta: boolean,
  history: ChatMessage[],
  messageText: string,
  storefrontSlug?: string,
  support?: HumanChat
): Promise<OgabasseyChatReply> {
  const endpoint = isSanta ? '/api/chat/santa' : '/api/chat';
  const expectedSlug = storefrontSlug?.trim();
  const useShoppingState = Boolean(expectedSlug && (!isSanta || expectedSlug === 'ogabassey'));
  const {previous, transcript} = storefrontConversation(history,
    (message) => !!message.requestFailed, (message) => !!message.uiEvents?.length);
  const candidate = useShoppingState && previous?.merchantSlug === expectedSlug ? previous?.shoppingState : undefined;
  const stateToSend = expectedSlug==='ogabassey' || checkpointSchema.safeParse(candidate).success ? candidate : undefined;
  const validHistory = transcript.filter((message) => !message.requestFailed && !message.localGreeting);
  // The route validates the request before choosing a backend. Reserve one slot for this question.
  const turns = !isSanta && useShoppingState
    ? validHistory.slice(1 - MAX_CHAT_MESSAGES)
    : validHistory;
  const ai = () => fetch(endpoint, {
    method: 'POST',
    headers: {
      ...(!isSanta
        ? {
            Accept: storefrontAgentUiContract.mediaType,
            'x-baci-chat-order-actions': '1',
            ...(directChatEnabled(expectedSlug)
              ? { [storefrontAgentUiContract.productSelectionHeader]: '1' }
              : {}),
          }
        : {}),
      'Content-Type': 'application/json',
      ...(expectedSlug
        ? { 'x-baci-storefront-slug': expectedSlug }
        : {}),
      ...(stateToSend ? { [SHOPPING_STATE_HEADER]: stateToSend } : {}),
    },
    body: JSON.stringify({
      ...(!isSanta ? { sessionId: getOrCreateChatSessionId() } : {}),
      messages: [
        ...turns.map((message) => ({
          role: message.role === 'model' ? 'assistant' : 'user',
          content: isSanta ? message.text : chatHistoryContent(message),
        })),
        { role: 'user', content: messageText },
      ],
    }),
  });

  const response = support
    ? await support.request(ai, [
        ...validHistory.map((message) => ({
          role: message.role === 'model' ? 'assistant' : 'user',
          content: chatHistoryContent(message).slice(0, 10000),
        })),
        { role: 'user', content: messageText },
      ])
    : await ai();
  if (!response.ok) throw new Error('Chat service unavailable');

  const merchantSlug = readSantaMerchantSlug(response);
  if (!isSanta && expectedSlug && merchantSlug !== expectedSlug) {
    throw new Error('Chat storefront could not be verified');
  }
  const endsService = !isSanta && merchantSlug===expectedSlug && !!expectedSlug &&
    response.headers.get('x-baci-chat-boundary')==='service-complete';
  const stateHeader = useShoppingState && merchantSlug === expectedSlug ? response.headers.get(SHOPPING_STATE_HEADER) : null;
  const shoppingState =
    stateHeader &&
    (checkpointSchema.safeParse(stateHeader).success ||
      (expectedSlug==='ogabassey' && readShoppingStateHeader(stateHeader)))
      ? stateHeader
      : undefined;
  const action = !isSanta && storefrontSlug === 'ogabassey' && merchantSlug === storefrontSlug && response.headers.get('x-baci-chat-action') === 'orders' ? 'orders' as const : undefined;
  const responseText = await readResponseText(response);
  const contentType = response.headers?.get('content-type') ?? '';
  if (!contentType.includes(storefrontAgentUiContract.mediaType)) {
    return {
      events: [],
      text: responseText,
      ...(merchantSlug ? { merchantSlug } : {}),
      ...(action ? { action } : {}),
      ...(endsService ? { endsService:true } : {}),
      ...(shoppingState ? { shoppingState } : {}),
    };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(responseText) as unknown;
  } catch {
    throw new Error('Chat returned an invalid agent UI response');
  }

  const parsed = storefrontAgentUiContract.responseSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new Error('Chat returned an invalid agent UI response');
  }

  return {
    events: parsed.data.events,
    text: parsed.data.text,
    ...(merchantSlug ? { merchantSlug } : {}),
    ...(action ? { action } : {}),
    ...(endsService ? { endsService:true } : {}),
      ...(shoppingState ? { shoppingState } : {}),
  };
}
