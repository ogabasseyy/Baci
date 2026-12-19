import {
  storefrontChatCardContext,
  storefrontSupport,
} from '@baci/shared/storefront';
import type { FlashListRef } from '@shopify/flash-list';
import { randomUUID } from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { Platform } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { CONFIG } from '@/lib/config';
import { santaEvents } from '@/services/santa-events';
import { useUIStore } from '@/stores/ui-store';
import { API_BASE_URL } from './constants';
import { requestChatReply } from './request-chat-reply';
import type { ChatMessage } from './types';
import { resolveSuggestionRoute, SUGGESTIONS } from './types';

function createWelcomeMessage(santaMode: boolean): ChatMessage {
  return {
    id: 'welcome',
    role: 'model',
    text: santaMode
      ? 'Ho ho ho! How can Santa help you today?'
      : 'Hello! How can I help you today?',
    timestamp: new Date(),
  };
}

function notifyReply() {
  if (Platform.OS === 'ios') {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
      () => undefined
    );
  }
}

export function useChat(
  santaMode: boolean,
  active = true,
  letterPhase?: 'draft' | 'open',
  owner = 'guest'
) {
  const { isChatOpen, chatInitialMessage } = useUIStore(
    useShallow((state) => ({
      isChatOpen: active && state.isChatOpen,
      chatInitialMessage: santaMode ? null : state.chatInitialMessage,
    }))
  );

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setIsLoading] = useState(false);

  const [channel] = useState(() => {
    const slug = CONFIG.MERCHANT_SLUG.trim();
    const key = `baci.support.${slug}.${owner}`;
    return storefrontSupport({
      slug,
      endpoint: `${API_BASE_URL}/api/chat`,
      uuid: randomUUID,
      load: () =>
        (Platform.OS === 'web'
          ? sessionStorage.getItem(key)
          : SecureStore.getItem(key)) ?? '',
      save: (value) =>
        Platform.OS === 'web'
          ? sessionStorage.setItem(key, value)
          : SecureStore.setItem(key, value),
    });
  });
  const support = santaMode ? undefined : channel;
  const [supportOffline, setSupportOffline] = useState(false);
  const generation = useRef(0);
  async function leaveSupport() {
    generation.current++;
    await support?.reset();
    generation.current++;
    setInput('');
    setRestoring(false);
    setSupportOffline(false);
  }
  const [restoring, setRestoring] = useState(() => !!support?.active());
  const isLoading = sending || restoring;
  useEffect(() => {
    if (!isChatOpen || !support) return;
    const poll = () => {
      const current = generation.current;
      void support
        .poll()
        .then((batch) => {
          if (current !== generation.current) return;
          if (!batch) return;
          // A draft addressed to the team must never cross into the AI channel.
          if (batch.closed) setInput('');
          setSupportOffline(false);
          setRestoring(false);
          if (!batch.messages.length && !batch.closed) return;
          setMessages((old) => [
            ...old,
            ...batch.messages.map((m) => ({
              supportOnly: true,
              id: `support-${m.id}`,
              role:
                m.sender === 'customer'
                  ? ('user' as const)
                  : ('model' as const),
              text: m.sender === 'store' ? `Support: ${m.text}` : m.text,
              timestamp: new Date(),
            })),
            ...(batch.closed
              ? [
                  {
                    role: 'model' as const,
                    supportOnly: true,
                    text: 'Human support has ended. Your next message will go to the AI assistant.',
                    id: `closed-${++_msgCounter.current}`,
                    timestamp: new Date(),
                  },
                ]
              : []),
          ]);
        })
        .catch(() => {
          if (current === generation.current) setSupportOffline(true);
        });
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [isChatOpen, support]);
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

  const handleSend = (
    messageText: string,
    newLetter = false,
    destination?: 'staff'
  ) => {
    if (destination && (!support || support.active())) return;
    const text = messageText
      .trim()
      .slice(0, storefrontChatCardContext.maxMessageLength)
      .trimEnd();
    if (!text || isLoading) return;

    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined
      );
    }

    const userMessage: ChatMessage = {
      ...(destination || support?.active() ? { supportOnly: true } : {}),
      id: `user-${++_msgCounter.current}`,
      role: 'user',
      text,
      timestamp: new Date(),
    };

    // An edited first letter replaces any failed attempt in Santa's context.
    const history = santaMode && newLetter ? [] : messages;
    setMessages((prev) =>
      santaMode && newLetter ? [userMessage] : [...prev, userMessage]
    );
    setInput('');
    setIsLoading(true);
    scrollToBottom();

    // Pass the prior history because the request appends this message itself.
    const submitted =
      santaMode && newLetter
        ? santaEvents.completion('santa_letter_submitted', 'chat')
        : undefined;
    void requestChatReply({
      support,
      destination,
      createMessageId: (prefix) => `${prefix}-${++_msgCounter.current}`,
      history,
      messageText: text,
      allowSantaLetter: !!letterPhase,
      onReply: () => {
        submitted?.();
        notifyReply();
      },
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

    handleSend(suggestion, false, match?.destination);
  };

  return {
    messages,
    input,
    setInput,
    supportOffline,
    supportActive: !!support?.active(),
    leaveSupport,
    isLoading,
    flatListRef,
    inputRef,
    handleSend,
    handleSuggestionPress,
    scrollToBottom,
  };
}
