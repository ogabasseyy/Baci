import { act, renderHook, waitFor } from '@testing-library/react-native';
import { chatHookFixture } from './use-chat.test-support';

const { state: mockChatState, makeMockResponse, useChat } = chatHookFixture;

describe('useChat requests', () => {
  it('displays and submits the same trimmed, bounded pasted message', async () => {
    const fetchMock = jest.fn().mockResolvedValue(makeMockResponse('AI reply'));
    global.fetch = fetchMock;
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(false));
    const body = 'x'.repeat(10_000);

    await act(async () => {
      result.current.handleSend(`${' '.repeat(10_001)}${body}tail`);
    });

    expect(result.current.messages.find((m) => m.role === 'user')?.text).toBe(
      body
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages.at(-1)).toEqual(
      {
        role: 'user',
        content: body,
      }
    );
  });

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

it('transfers a failed turn to support and sends follow-ups without invoking AI', async () => {
  const headers = {
    'x-baci-santa-merchant-slug': 'ogabassey',
    'x-baci-chat-fallback': 'static',
  };
  const send = jest
    .fn()
    .mockResolvedValueOnce(makeMockResponse('Offline', true, headers))
    .mockImplementation(async () => ({
      ok: true,
      headers: new Headers(headers),
      json: async () => ({ closed: false, messages: [] }),
    }));
  global.fetch = send;
  mockChatState.isChatOpen = true;
  const { result } = renderHook(() => useChat(false));
  await act(async () => {
    result.current.handleSend('Which phone?');
  });
  expect(result.current.messages.at(-1)?.text).toContain('team');
  await act(async () => {
    result.current.handleSend('Blue please');
  });
  expect(
    result.current.messages.slice(-3).every((turn) => turn.supportOnly)
  ).toBe(true);
  expect(send.mock.calls.map(([, args]) => JSON.parse(args.body).op)).toEqual([
    undefined,
    'start',
    'send',
  ]);
});
