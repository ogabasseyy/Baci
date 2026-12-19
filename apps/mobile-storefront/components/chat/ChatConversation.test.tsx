import { act, render } from '@testing-library/react-native';
import { isValidElement } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { ChatConversation } from './ChatConversation';
import { ChatModal } from './ChatModal';
import { useChat } from './use-chat';

jest.mock('./ChatModal', () => ({ ChatModal: jest.fn(() => null) }));
jest.mock('./use-chat', () => ({ useChat: jest.fn() }));

const mockChat = {
  messages: [],
  supportOffline: false,
  supportActive: false,
  leaveSupport: jest.fn(),
  input: 'Question draft',
  isLoading: false,
  flatListRef: { current: null },
  inputRef: { current: null },
  setInput: jest.fn(),
  handleSend: jest.fn(),
  handleSuggestionPress: jest.fn(),
  scrollToBottom: jest.fn(),
} satisfies ReturnType<typeof useChat>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useChat).mockReturnValue(mockChat);
});

it.each([
  false,
  true,
])('renders the requested chat mode and connects its composer (%s)', (santaMode) => {
  const onClose = jest.fn();
  render(
    <ChatConversation
      hidden={false}
      visible
      santaMode={santaMode}
      onClose={onClose}
    />
  );

  expect(useChat).toHaveBeenCalledWith(
    santaMode,
    true,
    undefined,
    ...(santaMode ? [] : ['guest'])
  );
  expect(jest.mocked(ChatModal).mock.calls.at(-1)?.[0]).toMatchObject({
    visible: true,
    santaMode,
    input: mockChat.input,
    onClose,
    onSend: mockChat.handleSend,
    onChangeInput: mockChat.setInput,
  });
});

it('keeps the chat session mounted while withholding the modal on a hidden screen', () => {
  render(
    <ChatConversation hidden visible santaMode={false} onClose={jest.fn()} />
  );

  expect(useChat).toHaveBeenCalledWith(false, true, undefined, 'guest');
  expect(ChatModal).not.toHaveBeenCalled();
});

it('reopens the composer for each letter request without losing an earlier reply', () => {
  const reply = {
    id: 'ai-1',
    role: 'model' as const,
    text: 'Dear Ada',
    timestamp: new Date(),
  };
  jest.mocked(useChat).mockReturnValue({ ...mockChat, messages: [reply] });
  useUIStore.setState(useUIStore.getInitialState());
  render(
    <ChatConversation
      visible
      hidden={false}
      santaMode
      onClose={jest.fn()}
      letter={{ draftKey: 'letter', canSend: true, onQuestion: jest.fn() }}
    />
  );
  const modal = () => jest.mocked(ChatModal).mock.calls.at(-1)?.[0];
  expect(modal()?.children).toBeNull();
  act(() => useUIStore.getState().openChat(undefined, 'wish'));
  const editor = modal()?.children;
  expect(editor).toBeTruthy();
  if (!isValidElement<{ onViewReply: () => void }>(editor))
    throw new Error('Expected letter composer');
  act(() => editor.props.onViewReply());
  expect(modal()?.children).toBeNull();
  expect(modal()?.messages).toEqual([reply]);
  act(() => useUIStore.getState().openChat(undefined, 'wish'));
  expect(modal()?.children).toBeTruthy();
  expect(mockChat.handleSend).not.toHaveBeenCalled();
});
it('offers support recovery independently of the letter composer', () => {
  jest.mocked(useChat).mockReturnValue({ ...mockChat, supportOffline: true });
  render(
    <ChatConversation
      hidden={false}
      visible
      santaMode={false}
      onClose={jest.fn()}
    />
  );
  expect(jest.mocked(ChatModal).mock.calls[0][0].supportRecovery).toBeDefined();
});
