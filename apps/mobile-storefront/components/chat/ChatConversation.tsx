import { ChatModal } from './ChatModal';
import { useChat } from './use-chat';

export function ChatConversation({
  festive,
  hidden,
  visible,
  santaMode,
  onClose,
}: {
  festive?: boolean;
  hidden: boolean;
  visible: boolean;
  santaMode: boolean;
  onClose: () => void;
}) {
  const chat = useChat(santaMode);
  if (hidden) return null;

  return (
    <ChatModal
      festive={festive}
      visible={visible}
      santaMode={santaMode}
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
    />
  );
}
