import { act, renderHook, waitFor } from '@testing-library/react-native';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';
import { chatHookFixture } from './use-chat.test-support';

const {
  state: mockChatState,
  makeMockResponse,
  mockFulfilSantaCartActions,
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
      'Ho ho ho! How can Santa help you today?'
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

  it('renders the server quote and passes only verified offers to the cart', async () => {
    const offer = {
      santaOfferId: '99999999-9999-4999-8999-999999999999',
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
    mockChatState.isChatOpen = true;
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
    mockChatState.isChatOpen = true;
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
      santaOfferId: '99999999-9999-4999-8999-999999999999',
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
    mockChatState.isChatOpen = true;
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
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages.at(-1)?.text).toBe(
      'Santa couldn’t confirm an offer. Please try your wish again.'
    );
    expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
  });

  it('shows a safe retry when a matching storefront returns malformed Santa JSON', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      makeMockResponse('{', true, {
        'content-type': 'application/vnd.baci.santa-offer+json',
        [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
      })
    );
    mockChatState.isChatOpen = true;
    const { result } = renderHook(() => useChat(true));

    await act(async () => result.current.handleSend('Add the phone'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages.at(-1)?.text).toBe(
      'Santa couldn’t confirm an offer. Please try your wish again.'
    );
    expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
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
it('the support control starts one staff conversation directly without invoking the AI', async () => {
  const send = jest
    .fn()
    .mockImplementation(async () =>
      Response.json(
        { closed: false, messages: [] },
        { headers: { [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey' } }
      )
    );
  global.fetch = send;
  mockChatState.isChatOpen = true;
  const { result } = renderHook(() => useChat(false));
  await act(async () => {
    result.current.handleSuggestionPress('Contact support');
  });
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0]?.[1].headers['x-baci-human-chat']).toBe('start');
  expect(JSON.parse(send.mock.calls[0]?.[1].body).messages).toEqual([
    { role: 'user', content: 'Contact support' },
  ]);
  expect(
    result.current.messages.some((m) => m.role === 'user' && m.supportOnly)
  ).toBe(true);
  await waitFor(() =>
    expect(result.current.messages.at(-1)?.text).toContain(
      'Our team has your conversation'
    )
  );
  expect(result.current.supportActive).toBe(true);
  expect(
    send.mock.calls.filter(
      ([_, init]) => init.headers['x-baci-human-chat'] === 'start'
    )
  ).toHaveLength(1);
});
