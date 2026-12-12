import * as SecureStore from 'expo-secure-store';
import { type ComponentProps, useEffect } from 'react';
import { Pressable, Text } from 'react-native';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { ChatModal } from './ChatModal';
import { SantaLetterComposer } from './SantaLetterComposer';
import { useChat } from './use-chat';

export function ChatConversation({
  festive,
  hidden,
  visible,
  santaMode,
  letter,
  onClose,
}: {
  festive?: boolean;
  hidden: boolean;
  visible: boolean;
  santaMode: boolean;
  letter?: Omit<ComponentProps<typeof SantaLetterComposer>, 'onSend'>;
  onClose: () => void;
}) {
  const chat = useChat(santaMode);
  const draftKey = letter?.draftKey;
  const hasReply =
    !!draftKey && chat.messages.some((message) => message.id.startsWith('ai-'));
  useEffect(() => {
    // Keep saved letters on network errors and rejected or out-of-window replies.
    if (hasReply && draftKey) {
      void SecureStore.deleteItemAsync(draftKey).catch(() => undefined);
    }
  }, [hasReply, draftKey]);
  if (hidden) return null;
  const last = chat.messages.at(-1);
  const failed =
    !hasReply && last?.id.startsWith('error-') ? last.text : undefined;
  const writing = letter && !hasReply && !chat.isLoading;
  const retryText = failed
    ? chat.messages.findLast((m) => m.role === 'user')?.text
    : undefined;

  return (
    <ChatModal
      festive={festive}
      visible={visible}
      santaMode={santaMode}
      letterMode={!!letter}
      composerAccessory={
        letter ? (
          <Pressable
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: 'center' }}
            onPress={letter.onQuestion}
          >
            <Text
              style={{
                color: SANTA_SAVINGS_PALETTE.highlight,
                fontWeight: '700',
              }}
            >
              Ask a question
            </Text>
          </Pressable>
        ) : undefined
      }
      messages={chat.messages}
      input={chat.input}
      isLoading={chat.isLoading}
      flatListRef={chat.flatListRef}
      inputRef={chat.inputRef}
      onClose={onClose}
      onSend={chat.handleSend}
      onChangeInput={chat.setInput}
      onSuggestionPress={chat.handleSuggestionPress}
      onScrollToBottom={chat.scrollToBottom}
    >
      {writing && letter ? (
        <SantaLetterComposer
          {...letter}
          error={failed}
          retryText={retryText}
          onSend={(text) => chat.handleSend(text, true)}
        />
      ) : null}
    </ChatModal>
  );
}
