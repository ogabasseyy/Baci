import { render } from '@testing-library/react-native';
import { ChatConversation } from './ChatConversation';
import { ChatModal } from './ChatModal';
import { useChat } from './use-chat';

jest.mock('./ChatModal', () => ({ ChatModal: jest.fn(() => null) }));
jest.mock('./use-chat', () => ({ useChat: jest.fn() }));

const mockChat = {
  messages: [],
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

  expect(useChat).toHaveBeenCalledWith(santaMode, true, undefined);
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

  expect(useChat).toHaveBeenCalledWith(false, true, undefined);
  expect(ChatModal).not.toHaveBeenCalled();
});
