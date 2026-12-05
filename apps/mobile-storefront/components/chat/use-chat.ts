import { stripSantaActions } from '@baci/shared/lib';
import { parseSantaWishWindowNotice } from '@baci/shared/lib/santa-holiday';
import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  santaWishOfferReplySchema,
} from '@baci/shared/lib/santa-wish-offer';
import type { FlashListRef } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { TextInputInstance } from 'react-native';
import { Platform } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { CONFIG } from '@/lib/config';
import { createLogger } from '@/lib/logger';
import { useUIStore } from '@/stores/ui-store';
import {
  API_BASE_URL,
  CHAT_REQUEST_TIMEOUT_MS,
  SANTA_MERCHANT_SLUG_HEADER,
  STOREFRONT_MERCHANT_SLUG_HEADER,
} from './constants';
import { readChatResponseText } from './read-chat-response';
import { fulfilSantaCartActions } from './santa-cart';
import type { ChatMessage } from './types';
import { resolveSuggestionRoute, SUGGESTIONS } from './types';

const log = createLogger('ChatWidget');
const SANTA_OFFER_RETRY =
  'Santa couldn’t confirm an offer. Please try your wish again.';
class SantaWishesUnavailable extends Error {}

function createWelcomeMessage(santaMode: boolean): ChatMessage {
  return {
    id: 'welcome',
    role: 'model',
    text: santaMode
      ? 'Ho ho ho! How can Santa AI help you today?'
      : 'Hello! How can I help you today?',
    timestamp: new Date(),
  };
}

type RequestChatReplyArgs = {
  createMessageId: (prefix: 'ai' | 'error') => string;
  history: ChatMessage[];
  messageText: string;
  santaMode: boolean;
  scrollToBottom: () => void;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
};

// Module-scope helper: try/finally cannot live inside the component body
// because React Compiler does not lower TryStatement finalizers yet.
async function requestChatReply({
  createMessageId,
  history,
  messageText,
  santaMode,
  scrollToBottom,
  setIsLoading,
  setMessages,
}: RequestChatReplyArgs): Promise<void> {
  try {
    const expectedMerchantSlug = CONFIG.MERCHANT_SLUG.trim();
    const endpoint = santaMode
      ? `${API_BASE_URL}/api/chat/santa`
      : `${API_BASE_URL}/api/chat`;

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      CHAT_REQUEST_TIMEOUT_MS
    );

    try {
      const requestBody = {
        messages: [
          ...history.map((m) => ({
            role: m.role === 'model' ? 'assistant' : 'user',
            content: m.text,
          })),
          { role: 'user', content: messageText },
        ],
      };

      const sendRequest = async () => {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: santaMode ? SANTA_WISH_OFFER_MEDIA_TYPE : 'text/plain',
            'Cache-Control': 'no-cache',
            [STOREFRONT_MERCHANT_SLUG_HEADER]: expectedMerchantSlug,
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

        const merchantSlug = response.headers
          .get(SANTA_MERCHANT_SLUG_HEADER)
          ?.trim();
        if (santaMode) {
          const contentType = response.headers
            .get('content-type')
            ?.split(';', 1)[0]
            ?.trim();
          if (
            contentType !== SANTA_WISH_OFFER_MEDIA_TYPE ||
            !merchantSlug ||
            merchantSlug !== expectedMerchantSlug
          ) {
            return { merchantSlug, text: SANTA_OFFER_RETRY, offers: [] };
          }
          const parsed = santaWishOfferReplySchema.safeParse(
            await response.json()
          );
          if (!parsed.success) throw new Error('Invalid Santa offer reply');
          return {
            merchantSlug,
            text: parsed.data.reply.trim(),
            offers: parsed.data.offers,
          };
        }
        const text = await readChatResponseText(response);
        log.info('Chat response received', {
          endpoint,
          status: response.status,
          length: text.length,
        });

        return { merchantSlug, text, offers: [] };
      };

      let chatReply = await sendRequest();

      if (!chatReply.text) {
        log.warn('Empty chat response, retrying once', { endpoint });
        chatReply = await sendRequest();
      }

      if (!chatReply.text) {
        throw new Error('Empty chat response');
      }
      const aiResponseText = chatReply.text;

      if (santaMode && chatReply.offers.length > 0) {
        void fulfilSantaCartActions({
          expectedMerchantSlug,
          resolvedMerchantSlug: chatReply.merchantSlug,
          signal: controller.signal,
          offers: chatReply.offers,
        });
      }

      const aiMessage: ChatMessage = {
        id: createMessageId('ai'),
        role: 'model',
        text: stripSantaActions(aiResponseText),
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, aiMessage]);

      if (Platform.OS === 'ios') {
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        ).catch(() => undefined);
      }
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

export function useChat(santaMode: boolean) {
  const { isChatOpen, chatInitialMessage } = useUIStore(
    useShallow((state) => ({
      isChatOpen: state.isChatOpen,
      chatInitialMessage: state.chatInitialMessage,
    }))
  );

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const flatListRef = useRef<FlashListRef<ChatMessage>>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const _msgCounter = useRef(0);

  const scrollToBottom = () => {
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);
  };

  // Seed the welcome message on the first open; the next render has messages.
  if (isChatOpen && messages.length === 0) {
    setMessages([createWelcomeMessage(santaMode)]);
  }

  const handleSend = (messageText: string) => {
    if (!messageText.trim() || isLoading) return;

    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined
      );
    }

    const userMessage: ChatMessage = {
      id: `user-${++_msgCounter.current}`,
      role: 'user',
      text: messageText.trim(),
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);
    scrollToBottom();

    // Pass the prior history because the request appends this message itself.
    void requestChatReply({
      createMessageId: (prefix) => `${prefix}-${++_msgCounter.current}`,
      history: messages,
      messageText,
      santaMode,
      scrollToBottom,
      setIsLoading,
      setMessages,
    });
  };

  // The auto-send effect calls the latest send handler without depending on it.
  const handleSendRef = useRef(handleSend);
  useEffect(() => {
    handleSendRef.current = handleSend;
  });

  // Auto-send initial message if provided by UIStore
  useEffect(() => {
    if (
      isChatOpen &&
      chatInitialMessage &&
      messages.length === 1 &&
      !isLoading
    ) {
      // Clear the seed to prevent auto-sending it twice.
      const msg = chatInitialMessage;
      useUIStore.getState().clearChatInitialMessage();

      const timer = setTimeout(() => {
        handleSendRef.current(msg);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [chatInitialMessage, isChatOpen, isLoading, messages.length]);

  const handleSuggestionPress = (suggestion: string) => {
    // Some chips navigate to a storefront screen.
    const match = SUGGESTIONS.find((entry) => entry.label === suggestion);
    const route = match ? resolveSuggestionRoute(match) : null;
    if (route) {
      router.push(route);
      return;
    }

    handleSend(suggestion);
  };

  return {
    messages,
    input,
    setInput,
    isLoading,
    flatListRef,
    inputRef,
    handleSend,
    handleSuggestionPress,
    scrollToBottom,
  };
}
