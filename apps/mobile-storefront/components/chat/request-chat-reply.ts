import { storefrontAgentUiContract } from '@baci/shared/contracts/storefront-agent-ui';
import { stripSantaActions } from '@baci/shared/lib';
import { parseSantaWishWindowNotice } from '@baci/shared/lib/santa-holiday';
import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import type { HumanChat } from '@baci/shared/storefront';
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
import { readSantaWishResponse } from './read-chat-response';
import { readShoppingChatReply } from './read-shopping-chat-reply';
import { fulfilSantaCartActions } from './santa-cart';
import type { ChatMessage } from './types';

const log = createLogger('ChatWidget');
const SHOPPING_STATE_HEADER = 'x-baci-shopping-state';
const MAX_SHOPPING_STATE_LENGTH = 3500;
class SantaWishesUnavailable extends Error {}

function boundedShoppingState(state: string | null) {
  if (state && state.length > MAX_SHOPPING_STATE_LENGTH) {
    log.warn('Shopping reply state exceeded the mobile limit', {
      length: state.length,
    });
    return undefined;
  }
  return state || undefined;
}

type RequestChatReplyArgs = {
  support?: HumanChat;
  allowSantaLetter?: boolean;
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
  support,
  allowSantaLetter,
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
    const forStaff = support?.active();
    const expectedMerchantSlug = CONFIG.MERCHANT_SLUG.trim();
    const letterEnabled =
      allowSantaLetter && !santaMode && expectedMerchantSlug === 'ogabassey';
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
        const ai = () =>
          expoFetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: santaMode
                ? SANTA_WISH_OFFER_MEDIA_TYPE
                : `${storefrontAgentUiContract.mediaType}, text/plain`,
              'Cache-Control': 'no-cache',
              ...(letterEnabled
                ? { [storefrontAgentUiContract.santaLetterHeader]: '1' }
                : {}),
              ...(previous ? { [SHOPPING_STATE_HEADER]: previous } : {}),
              ...(santaMode
                ? {}
                : {
                    [storefrontAgentUiContract.viewOnlyCartHeader]: '1',
                    [storefrontAgentUiContract.productSelectionHeader]: '1',
                  }),
              [STOREFRONT_MERCHANT_SLUG_HEADER]: expectedMerchantSlug,
            },
            signal: controller.signal,
            body: JSON.stringify(requestBody),
          });

        const response = support
          ? await support.request(ai, [
              ...history
                .filter(
                  (m) =>
                    m.text && m.id !== 'welcome' && !m.id.startsWith('error-')
                )
                .map((m) => ({
                  role: m.role === 'model' ? 'assistant' : 'user',
                  content: m.events?.length
                    ? appendStorefrontChatCardContext(m.text, [
                        getChatDisplayProducts(m.events).map(
                          ({ id, name }) => ({ id, name })
                        ),
                      ])
                    : m.text.slice(0, 10000),
                })),
              { role: 'user', content: messageText.slice(0, 10000) },
            ])
          : await ai();
        if (!response.ok) {
          if (santaMode && response.status === 409) {
            const body: unknown = await response.json().catch(() => null);
            const notice = parseSantaWishWindowNotice(body);
            if (notice) throw new SantaWishesUnavailable(notice);
          }
          throw new Error(`Chat service unavailable (${response.status})`);
        }

        if (santaMode) {
          const wish = await readSantaWishResponse(
            response,
            expectedMerchantSlug
          );
          // Keep local fallback copy out of model history and skip success haptics.
          if (wish.rejected) {
            throw new SantaWishesUnavailable(wish.text);
          }
          return {
            ...wish,
            catalogUnavailable: false,
            events: [],
            shoppingState: boundedShoppingState(
              response.headers.get(SHOPPING_STATE_HEADER)
            ),
            verifiedSources: undefined,
            santaHelp: false,
          };
        }

        // Shopping replies attest the resolved storefront using the legacy header.
        const merchantSlug = response.headers
          .get(SANTA_MERCHANT_SLUG_HEADER)
          ?.trim();
        // Shopping text can contain merchant-specific prices even without cards.
        if (merchantSlug !== expectedMerchantSlug) {
          throw new Error(
            merchantSlug
              ? 'Chat storefront mismatch'
              : 'Chat storefront header missing'
          );
        }
        const { text, events, verifiedSources, santaHelp } =
          await readShoppingChatReply(response);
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

        return {
          catalogUnavailable:
            response.headers.get('x-baci-chat-catalog') === 'unavailable' ||
            response.headers.get('x-baci-chat-fallback') ===
              'catalog_unavailable',
          merchantSlug,
          santaHelp: letterEnabled && santaHelp,
          offers: [],
          shoppingState: boundedShoppingState(
            response.headers.get(SHOPPING_STATE_HEADER)
          ),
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

      // The reply carries verified Santa offers independently of its text.
      if (santaMode && chatReply.offers.length) {
        void fulfilSantaCartActions({
          expectedMerchantSlug,
          resolvedMerchantSlug: chatReply.merchantSlug,
          signal: controller.signal,
          offers: chatReply.offers,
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
        ...(forStaff || support?.active() ? { supportOnly: true } : {}),
        id: createMessageId(chatReply.catalogUnavailable ? 'error' : 'ai'),
        role: 'model',
        text: santaMode ? displayText : formatEkaetteReplyText(displayText),
        ...(chatReply.santaHelp &&
        !chatReply.catalogUnavailable &&
        displayText.trim()
          ? { santaHelp: true }
          : {}),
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
