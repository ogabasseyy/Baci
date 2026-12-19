import * as SecureStore from 'expo-secure-store';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { santaEvents } from '@/services/santa-events';
import { useUIStore } from '@/stores/ui-store';
import { ChatModal } from './ChatModal';
import { SantaLetterComposer } from './SantaLetterComposer';
import { useChat } from './use-chat';

export function ChatConversation({
  owner = 'guest',
  festive,
  hidden,
  visible,
  santaMode,
  letter: campaign,
  onWriteLetter,
  onClose,
}: {
  owner?: string;
  festive?: boolean;
  hidden: boolean;
  visible: boolean;
  santaMode: boolean;
  letter?: Omit<
    ComponentProps<typeof SantaLetterComposer>,
    'onSend' | 'onViewReply'
  >;
  onWriteLetter?: () => void;
  onClose: () => void;
}) {
  // Retain both sessions across the banner and Back to chat. Only the active
  // session can consume a new enquiry, and each sends its own history.
  const phase =
    festive && onWriteLetter && campaign
      ? campaign.canSend
        ? 'open'
        : 'draft'
      : undefined;
  const shopping = useChat(false, !santaMode, phase, owner);
  const santa = useChat(true, santaMode, undefined);
  const chat = santaMode ? santa : shopping;
  const letter = santaMode ? campaign : undefined;
  const letterRequest = useUIStore((state) => state.letterRequest);
  const [completedRequest, setCompletedRequest] = useState<number | null>(0);
  const newLetter = letterRequest !== completedRequest;
  const [staged, setStaged] = useState<string>();
  const draftKey = campaign?.draftKey;
  const hasReply =
    !!draftKey &&
    santa.messages.some((message) => message.id.startsWith('ai-'));
  useEffect(() => {
    // Keep saved letters on network errors and rejected or out-of-window replies.
    if (hasReply && draftKey) {
      void SecureStore.deleteItemAsync(draftKey).catch(() => undefined);
    }
  }, [hasReply, draftKey]);
  const opened = useRef<'chat' | 'letter' | null>(null);
  useEffect(() => {
    const mode =
      visible && !hidden && festive ? (santaMode ? 'letter' : 'chat') : null;
    if (mode && opened.current !== mode) {
      if (!opened.current) santaEvents.record('santa_chat_opened');
      if (mode === 'letter') santaEvents.record('santa_letter_opened');
    }
    opened.current = mode;
  }, [visible, hidden, festive, santaMode]);
  if (hidden) return null;
  const last = chat.messages.at(-1);
  const failed =
    !hasReply && last?.id.startsWith('error-') ? last.text : undefined;
  const writing = letter && (newLetter || !hasReply) && !chat.isLoading;
  const retryText = failed
    ? chat.messages.findLast((m) => m.role === 'user')?.text
    : undefined;

  return (
    <ChatModal
      festive={festive}
      onWriteLetter={
        phase && onWriteLetter
          ? () => {
              setCompletedRequest(null);
              onWriteLetter();
            }
          : undefined
      }
      onBackToChat={letter?.onQuestion}
      visible={visible}
      santaMode={santaMode}
      letterMode={!!letter}
      supportRecovery={
        chat.supportOffline ? (
          <Pressable
            accessibilityRole="button"
            onPress={chat.leaveSupport}
            style={{ minHeight: 44 }}
          >
            <Text>Support is reconnecting. Leave support and return to AI</Text>
          </Pressable>
        ) : undefined
      }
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
              Back to chat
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
      supportActive={chat.supportActive}
      onSuggestionPress={chat.handleSuggestionPress}
      onScrollToBottom={chat.scrollToBottom}
    >
      {writing && letter ? (
        <SantaLetterComposer
          {...letter}
          error={failed}
          retryText={staged ?? retryText}
          onDraftChange={setStaged}
          onViewReply={
            hasReply ? () => setCompletedRequest(letterRequest) : undefined
          }
          onSend={(text) => {
            setCompletedRequest(letterRequest);
            setStaged(undefined);
            chat.handleSend(text, true);
          }}
        />
      ) : null}
    </ChatModal>
  );
}
