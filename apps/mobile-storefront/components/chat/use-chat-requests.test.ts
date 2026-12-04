import { act, renderHook, waitFor } from '@testing-library/react-native';
import { chatHookFixture } from './use-chat.test-support';

const { state: mockChatState, makeMockResponse, useChat } = chatHookFixture;

describe('useChat requests', () => {
  it('adds user message to messages array after handleSend', async () => {
    // Arrange
    global.fetch = jest.fn().mockResolvedValue(makeMockResponse('AI reply'));
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Hello there');
    });

    // Assert: welcome message + user message + AI message
    await waitFor(() => {
      expect(result.current.messages.length).toBeGreaterThanOrEqual(2);
    });

    const userMsg = result.current.messages.find((m) => m.role === 'user');
    expect(userMsg).toBeDefined();
    expect(userMsg?.text).toBe('Hello there');
  });

  it('calls fetch with the correct endpoint', async () => {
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
      result.current.handleSend('Test message');
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });

    // Assert
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toContain('/api/chat');
    expect(options.method).toBe('POST');
    expect(options.headers['Content-Type']).toBe('application/json');
  });

  it('calls the santa endpoint when santaMode is true', async () => {
    // Arrange
    const mockFetch = jest
      .fn()
      .mockResolvedValue(makeMockResponse('Santa reply'));
    global.fetch = mockFetch;
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Test message');
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });

    // Assert
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('/api/chat/santa');
  });

  it('handles network errors gracefully by adding an error message', async () => {
    // Arrange
    global.fetch = jest.fn().mockRejectedValue(new Error('Network failure'));
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Hello');
    });

    // Assert: an error model message is added
    await waitFor(() => {
      const errorMsg = result.current.messages.find(
        (m) => m.role === 'model' && m.id.startsWith('error-')
      );
      expect(errorMsg).toBeDefined();
      expect(errorMsg?.text).toContain("I'm having trouble connecting");
    });
  });

  it('handles network errors in santa mode with appropriate error message', async () => {
    // Arrange
    global.fetch = jest.fn().mockRejectedValue(new Error('Network failure'));
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Hello');
    });

    // Assert: a santa-mode error message is added
    await waitFor(() => {
      const errorMsg = result.current.messages.find(
        (m) => m.role === 'model' && m.id.startsWith('error-')
      );
      expect(errorMsg).toBeDefined();
      expect(errorMsg?.text).toBeTruthy();
    });
  });

  it('handles non-ok response by adding an error message', async () => {
    // Arrange
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, body: null, status: 500 });
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Hello');
    });

    await waitFor(() => {
      const errorMsg = result.current.messages.find(
        (m) => m.role === 'model' && m.id.startsWith('error-')
      );
      expect(errorMsg).toBeDefined();
    });
  });

  it('sets isLoading to false after successful response', async () => {
    // Arrange
    global.fetch = jest.fn().mockResolvedValue(makeMockResponse('Done'));
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    // Act
    await act(async () => {
      result.current.handleSend('Hello');
    });

    // Assert: isLoading is false after completion
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
  });
});
