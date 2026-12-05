import { act, renderHook, waitFor } from '@testing-library/react-native';

const mockFulfilSantaCartActions = jest.fn();
const mockRouterPush = jest.fn();

jest.mock('./santa-cart', () => ({
  fulfilSantaCartActions: (args: unknown) => mockFulfilSantaCartActions(args),
}));

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockRouterPush(...args) },
}));

import { SANTA_MERCHANT_SLUG_HEADER } from './constants';
import { useChat } from './use-chat';

// Mock the UI store
const mockClearChatInitialMessage = jest.fn();
const mockGetState = jest.fn(() => ({
  clearChatInitialMessage: mockClearChatInitialMessage,
}));

let mockIsChatOpen = false;
let mockChatInitialMessage: string | null = null;

jest.mock('@/stores/ui-store', () => ({
  useUIStore: jest.fn(
    (
      selector: (state: {
        isChatOpen: typeof mockIsChatOpen;
        chatInitialMessage: typeof mockChatInitialMessage;
        clearChatInitialMessage: typeof mockClearChatInitialMessage;
      }) => unknown
    ) => {
      const state = {
        isChatOpen: mockIsChatOpen,
        chatInitialMessage: mockChatInitialMessage,
        clearChatInitialMessage: mockClearChatInitialMessage,
      };
      return selector(state);
    }
  ),
}));

// Attach getState to the mocked useUIStore after jest.mock is set up
import { useUIStore } from '@/stores/ui-store';

(useUIStore as unknown as { getState: typeof mockGetState }).getState =
  mockGetState;

// Mock expo-haptics
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: {
    Success: 'success',
    Error: 'error',
    Warning: 'warning',
  },
}));

// Mock logger
jest.mock('@/lib/logger', () => ({
  createLogger: jest.fn(() => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  })),
}));

// Create a helper to build a mock streaming response
function makeMockResponse(
  text: string,
  ok = true,
  headers: Record<string, string> = {}
) {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(text);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoded);
      controller.close();
    },
  });

  return {
    ok,
    body: stream,
    headers: new Headers(headers),
    text: async () => text,
  };
}

describe('useChat', () => {
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    mockIsChatOpen = false;
    mockChatInitialMessage = null;
    mockClearChatInitialMessage.mockClear();
    mockGetState.mockClear();
    mockFulfilSantaCartActions.mockClear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllTimers();
  });

  it('initializes with an empty messages array', () => {
    const { result } = renderHook(() => useChat(false));

    expect(result.current.messages).toEqual([]);
  });

  it('sets a welcome message when chat opens', async () => {
    // Arrange: chat is closed initially, then opened
    mockIsChatOpen = false;
    const { result, rerender } = renderHook(() => useChat(false));

    expect(result.current.messages).toHaveLength(0);

    // Act: open chat
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    expect(result.current.messages[0].text).toBe(
      'Ho ho ho! How can Santa AI help you today?'
    );
  });

  it('adds user message to messages array after handleSend', async () => {
    // Arrange
    global.fetch = jest.fn().mockResolvedValue(makeMockResponse('AI reply'));
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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

  it('handleSuggestionPress sends the suggestion text', async () => {
    // Arrange
    const mockFetch = jest.fn().mockResolvedValue(makeMockResponse('AI reply'));
    global.fetch = mockFetch;
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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
    mockIsChatOpen = true;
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

  it('renders the server quote and passes only verified offers to the cart', async () => {
    const offer = {
      productId: '0c91a204-3305-4397-80a8-e5d9e28a703f',
      slug: 'phone',
      name: 'Phone',
      catalogPrice: 100_000,
      grantedPrice: 98_000,
      currency: 'NGN',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const response = {
      reply: "Santa's price for Phone: ₦98,000.",
      offers: [offer],
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ...makeMockResponse(JSON.stringify(response), true, {
        'content-type': 'application/vnd.baci.santa-offer+json; charset=utf-8',
        [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
      }),
      json: async () => response,
    });
    global.fetch = fetchMock;
    mockIsChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));

    await waitFor(() =>
      expect(result.current.messages.at(-1)?.text).toBe(response.reply)
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/santa'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/vnd.baci.santa-offer+json',
        }),
      })
    );
    expect(mockFulfilSantaCartActions).toHaveBeenCalledWith({
      expectedMerchantSlug: 'ogabassey',
      resolvedMerchantSlug: 'ogabassey',
      offers: [offer],
      signal: expect.any(AbortSignal),
    });
  });

  it('shows a safe retry when a legacy server sends a plain-text wish price', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      makeMockResponse(
        'I can offer you ₦98,000. ACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:98000.',
        true,
        {
          'content-type': 'text/plain',
          [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
        }
      )
    );
    mockIsChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages.at(-1)?.text).toBe(
      'Santa couldn’t confirm an offer. Please try your wish again.'
    );
    expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
  });

  it.each([
    ['missing storefront', undefined, true],
    ['different storefront with offers', 'winter-store', true],
    ['different storefront without offers', 'winter-store', false],
  ] as const)('hides a successful wish reply from a %s', async (_label, merchantSlug, hasOffer) => {
    const offer = {
      productId: '0c91a204-3305-4397-80a8-e5d9e28a703f',
      slug: 'phone',
      name: 'Phone',
      catalogPrice: 100_000,
      grantedPrice: 98_000,
      currency: 'NGN',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const response = {
      reply: "Santa's price for Phone: ₦98,000.",
      offers: hasOffer ? [offer] : [],
    };
    global.fetch = jest.fn().mockResolvedValue({
      ...makeMockResponse(JSON.stringify(response), true, {
        'content-type': 'application/vnd.baci.santa-offer+json',
        ...(merchantSlug ? { [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug } : {}),
      }),
      json: async () => response,
    });
    mockIsChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.messages.at(-1)?.text).toBe(
      'Santa couldn’t confirm an offer. Please try your wish again.'
    );
    expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
  });

  it('refuses an invalid structured offer without executing legacy directives', async () => {
    const response = {
      reply: 'ACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:0',
      offers: [{ grantedPrice: 0 }],
    };
    global.fetch = jest.fn().mockResolvedValue({
      ...makeMockResponse(JSON.stringify(response), true, {
        'content-type': 'application/vnd.baci.santa-offer+json',
        [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
      }),
      json: async () => response,
    });
    mockIsChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));

    await waitFor(() =>
      expect(result.current.messages.at(-1)?.text).toContain(
        'workshop is a bit busy'
      )
    );
    expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
  });

  it('sets isLoading to false after successful response', async () => {
    // Arrange
    global.fetch = jest.fn().mockResolvedValue(makeMockResponse('Done'));
    mockIsChatOpen = true;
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
