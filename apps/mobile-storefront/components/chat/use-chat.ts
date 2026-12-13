import { storefrontChatCardContext } from '@baci/shared/storefront';
import type { FlashListRef } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { Platform } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { santaEvents } from '@/services/santa-events';
import { useUIStore } from '@/stores/ui-store';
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
  letterPhase?: 'draft' | 'open'
) {
  const { isChatOpen, chatInitialMessage } = useUIStore(
    useShallow((state) => ({
      isChatOpen: active && state.isChatOpen,
      chatInitialMessage: santaMode ? null : state.chatInitialMessage,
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

  const handleSend = (messageText: string, newLetter = false) => {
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
