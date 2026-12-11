import { storefrontAgentUiContract } from '@baci/shared/contracts/storefront-agent-ui';
import { stripSantaActions } from '@baci/shared/lib';
import { parseSantaWishWindowNotice } from '@baci/shared/lib/santa-holiday';
import {
  appendStorefrontChatCardContext,
  formatEkaetteReplyText,
  isStorefrontShoppingAcknowledgement,
  retainStorefrontShoppingRationale,
  storefrontChatCardContext,
} from '@baci/shared/storefront';
import { fetch as expoFetch } from 'expo/fetch';
import type { Dispatch, SetStateAction } from 'react';
import { CONFIG } from '@/lib/config';
import { createLogger } from '@/lib/logger';
import {
  API_BASE_URL,
  CHAT_REQUEST_TIMEOUT_MS,
  SANTA_MERCHANT_SLUG_HEADER,
  STOREFRONT_MERCHANT_SLUG_HEADER,
} from './constants';
import { getChatDisplayProducts } from './get-chat-display-products';
import { readChatResponseText } from './read-chat-response';
import { readShoppingChatReply } from './read-shopping-chat-reply';
import { fulfilSantaCartActions } from './santa-cart';
import type { ChatMessage } from './types';

const log = createLogger('ChatWidget');
const SHOPPING_STATE_HEADER = 'x-baci-shopping-state';
const MAX_SHOPPING_STATE_LENGTH = 3500;
class SantaWishesUnavailable extends Error {}

type RequestChatReplyArgs = {
  createMessageId: (prefix: 'ai' | 'error') => string;
  history: ChatMessage[];
  messageText: string;
  onReply: () => void;
  santaMode: boolean;
  scrollToBottom: () => void;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
};

export async function requestChatReply({
  createMessageId,
  history,
  messageText,
  onReply,
  santaMode,
  scrollToBottom,
  setIsLoading,
  setMessages,
}: RequestChatReplyArgs): Promise<void> {
  try {
    const endpoint = santaMode
      ? `${API_BASE_URL}/api/chat/santa`
      : `${API_BASE_URL}/api/chat`;

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      CHAT_REQUEST_TIMEOUT_MS
    );

    try {
      const { maxMessageLength } = storefrontChatCardContext;
      const requestBody = {
        messages: [
          ...history
            .filter(
              (m) => m.text && m.id !== 'welcome' && !m.id.startsWith('error-')
            )
            .slice(-49)
            .map((m) => ({
              role: m.role === 'model' ? 'assistant' : 'user',
              content:
                m.role === 'model'
                  ? appendStorefrontChatCardContext(
                      m.shoppingState || m.events?.length
                        ? retainStorefrontShoppingRationale(m.text) ||
                            'Catalog options were shown.'
                        : m.text,
                      [
                        getChatDisplayProducts(m.events ?? []).map(
                          ({ id, name }) => ({ id, name })
                        ),
                      ].filter((group) => group.length)
                    )
                  : m.text.slice(0, maxMessageLength),
            })),
          { role: 'user', content: messageText.slice(0, maxMessageLength) },
        ],
      };

      const previous = history.findLast((message, index) => {
        if (message.role !== 'model') return false;
        // A catalog outage can still acknowledge an updated selection.
        if (message.shoppingState) return true;
        if (message.id.startsWith('error-')) return false;
        const preceding = history[index - 1];
        return Boolean(
          message.events?.length ||
            preceding?.role !== 'user' ||
            !isStorefrontShoppingAcknowledgement(preceding.text)
        );
      })?.shoppingState;
      const sendRequest = async () => {
        const response = await expoFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: santaMode
              ? 'text/plain'
              : `${storefrontAgentUiContract.mediaType}, text/plain`,
            'Cache-Control': 'no-cache',
            ...(!santaMode && previous
              ? { [SHOPPING_STATE_HEADER]: previous }
              : {}),
            ...(santaMode
              ? {}
              : {
                  [storefrontAgentUiContract.viewOnlyCartHeader]: '1',
                  [storefrontAgentUiContract.productSelectionHeader]: '1',
                }),
            [STOREFRONT_MERCHANT_SLUG_HEADER]: CONFIG.MERCHANT_SLUG.trim(),
          },
          signal: controller.signal,
          body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
          if (santaMode && response.status === 409) {
            const body: unknown = await response.json().catch(() => null);
            const notice = parseSantaWishWindowNotice(body);
            if (notice) throw new SantaWishesUnavailable(notice);
          }
          throw new Error(`Chat service unavailable (${response.status})`);
        }

        // Both routes attest the resolved storefront using Santa's legacy response header.
        const merchantSlug = response.headers
          .get(SANTA_MERCHANT_SLUG_HEADER)
          ?.trim();
        // Shopping text can contain merchant-specific prices even without cards.
        if (merchantSlug !== CONFIG.MERCHANT_SLUG.trim()) {
          throw new Error(
            merchantSlug
              ? 'Chat storefront mismatch'
              : 'Chat storefront header missing'
          );
        }
        const { text, events, verifiedSources } = santaMode
          ? {
              text: await readChatResponseText(response),
              events: [],
              verifiedSources: undefined,
            }
          : await readShoppingChatReply(response);
        if (text === null)
          throw new Error('Chat reply exceeded the body size limit');
        let rejectedRoutes = 0;
        getChatDisplayProducts(events, () => rejectedRoutes++);
        if (rejectedRoutes > 0) {
          log.warn('Shopping reply contained unusable native product routes', {
            count: rejectedRoutes,
          });
        }
        log.info('Chat response received', {
          endpoint,
          status: response.status,
          length: text.length,
        });

        const state = santaMode
          ? null
          : response.headers.get(SHOPPING_STATE_HEADER);
        if (state && state.length > MAX_SHOPPING_STATE_LENGTH) {
          log.warn('Shopping reply state exceeded the mobile limit', {
            length: state.length,
          });
        }
        const shoppingState =
          state && state.length <= MAX_SHOPPING_STATE_LENGTH
            ? state
            : undefined;
        return {
          catalogUnavailable:
            !santaMode &&
            (response.headers.get('x-baci-chat-catalog') === 'unavailable' ||
              response.headers.get('x-baci-chat-fallback') ===
                'catalog_unavailable'),
          merchantSlug,
          shoppingState,
          text,
          events,
          verifiedSources,
        };
      };

      let chatReply = await sendRequest();

      // A transient empty reply may be retried within the original deadline.
      if (!chatReply.text && !controller.signal.aborted) {
        log.warn('Empty chat response, retrying once', { endpoint });
        chatReply = await sendRequest();
      }

      if (!chatReply.text) {
        throw new Error('Empty chat response');
      }
      const aiResponseText = chatReply.text;

      // In Santa mode, fulfil any ADD_TO_CART wish before the directive is
      // stripped from the displayed text. Fire-and-forget so the reply renders
      // immediately; fulfilSantaCartActions surfaces its own success/error
      // toast and ignores replies resolved for another storefront.
      if (santaMode) {
        void fulfilSantaCartActions({
          expectedMerchantSlug: CONFIG.MERCHANT_SLUG.trim(),
          resolvedMerchantSlug: chatReply.merchantSlug,
          signal: controller.signal,
          text: aiResponseText,
        });
      }

      // Strip cart directives without collapsing shopping comparison paragraphs.
      const displayText =
        santaMode || /ACTION:ADD_TO_CART/i.test(aiResponseText)
          ? stripSantaActions(aiResponseText, {
              preserveLineBreaks: !santaMode,
            })
          : aiResponseText;

      const aiMessage: ChatMessage = {
        id: createMessageId(chatReply.catalogUnavailable ? 'error' : 'ai'),
        role: 'model',
        text: formatEkaetteReplyText(displayText),
        ...(chatReply.shoppingState
          ? { shoppingState: chatReply.shoppingState }
          : {}),
        ...(chatReply.events.length ? { events: chatReply.events } : {}),
        ...(chatReply.verifiedSources
          ? { verifiedSources: chatReply.verifiedSources }
          : {}),
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, aiMessage]);

      onReply();
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error) {
    const wishesUnavailable = error instanceof SantaWishesUnavailable;
    if (!wishesUnavailable) log.error('Chat error:', error);

    const errorMessage: ChatMessage = {
      id: createMessageId('error'),
      role: 'model',
      text: wishesUnavailable
        ? error.message
        : santaMode
          ? "Ho ho ho! Santa's workshop is a bit busy right now. Please try again!"
          : "I'm having trouble connecting right now. Please try again later.",
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, errorMessage]);
  } finally {
    setIsLoading(false);
    scrollToBottom();
  }
}
