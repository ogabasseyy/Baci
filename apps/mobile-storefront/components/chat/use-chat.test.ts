import { act, renderHook, waitFor } from '@testing-library/react-native';
import { chatHookFixture } from './use-chat.test-support';

const {
  state: mockChatState,
  makeMockResponse,
  mockRouterPush,
  useChat,
} = chatHookFixture;

describe('useChat state and suggestions', () => {
  it('initializes with an empty messages array', () => {
    const { result } = renderHook(() => useChat(false));

    expect(result.current.messages).toEqual([]);
  });

  it('sets a welcome message when chat opens', async () => {
    // Arrange: chat is closed initially, then opened
    mockChatState.isChatOpen = false;
    const { result, rerender } = renderHook(() => useChat(false));

    expect(result.current.messages).toHaveLength(0);

    // Act: open chat
    mockChatState.isChatOpen = true;
    rerender({});

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Assert
    expect(result.current.messages[0].role).toBe('model');
    expect(result.current.messages[0].text).toBe(
      'Hello! How can I help you today?'
    );
    expect(result.current.messages[0].id).toBe('welcome');
  });

  it('sets a santa welcome message when santaMode is true', async () => {
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    expect(result.current.messages[0].text).toBe(
      'Ho ho ho! How can Santa AI help you today?'
    );
  });

  it('handleSuggestionPress sends the suggestion text', async () => {
    // Arrange
    const mockFetch = jest.fn().mockResolvedValue(makeMockResponse('AI reply'));
    global.fetch = mockFetch;
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSuggestionPress('Track my order');
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });

    // Assert: user message with suggestion text exists
    const userMsg = result.current.messages.find(
      (m) => m.role === 'user' && m.text === 'Track my order'
    );
    expect(userMsg).toBeDefined();
  });

  it('handleSuggestionPress deep-links repair-quote chips instead of sending a message', async () => {
    // Arrange
    const mockFetch = jest.fn();
    global.fetch = mockFetch;
    mockChatState.isChatOpen = true;
    mockRouterPush.mockClear();
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSuggestionPress('Repair quote');
    });

    // Assert: navigated to /repairs, no chat message sent
    expect(mockRouterPush).toHaveBeenCalledWith('/repairs');
    expect(mockFetch).not.toHaveBeenCalled();
    const userMsg = result.current.messages.find(
      (m) => m.role === 'user' && m.text === 'Repair quote'
    );
    expect(userMsg).toBeUndefined();
  });

  it('does not send empty or whitespace-only messages', async () => {
    // Arrange
    const mockFetch = jest.fn();
    global.fetch = mockFetch;
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('   ');
    });

    // Assert: fetch was not called
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
