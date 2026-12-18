const mockFulfilSantaCartActions = jest.fn();
const mockRouterPush = jest.fn();

jest.mock('./santa-cart', () => ({
  fulfilSantaCartActions: (args: unknown) => mockFulfilSantaCartActions(args),
}));

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockRouterPush(...args) },
}));

import { SANTA_MERCHANT_SLUG_HEADER } from './constants';

// Mock the UI store
const mockClearChatInitialMessage = jest.fn();
const mockGetState = jest.fn(() => ({
  clearChatInitialMessage: mockClearChatInitialMessage,
}));

const mockChatState = {
  isChatOpen: false,
  chatInitialMessage: null as string | null,
};

jest.mock('@/stores/ui-store', () => ({
  useUIStore: jest.fn(
    (
      selector: (state: {
        isChatOpen: typeof mockChatState.isChatOpen;
        chatInitialMessage: typeof mockChatState.chatInitialMessage;
        clearChatInitialMessage: typeof mockClearChatInitialMessage;
      }) => unknown
    ) => {
      const state = {
        isChatOpen: mockChatState.isChatOpen,
        chatInitialMessage: mockChatState.chatInitialMessage,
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
  headers: Record<string, string> = {
    [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
  }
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

let originalFetch: typeof global.fetch;

beforeEach(() => {
  originalFetch = global.fetch;
  mockChatState.isChatOpen = false;
  mockChatState.chatInitialMessage = null;
  mockClearChatInitialMessage.mockClear();
  mockGetState.mockClear();
  mockFulfilSantaCartActions.mockClear();
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.clearAllTimers();
});

import { useChat } from './use-chat';

export const chatHookFixture = {
  state: mockChatState,
  makeMockResponse,
  mockFulfilSantaCartActions,
  mockRouterPush,
  useChat,
};
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));
