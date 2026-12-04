import { jest } from '@jest/globals';
import type { FetchImplementation } from '@/types/fetch';

type MockAuthError = { message?: string; status?: number } | null;
type MockSessionResult = {
  data: {
    session: { access_token: string; user?: { id: string } } | null;
  };
  error?: MockAuthError;
};
type MockUserResult = {
  data: { user: { id: string } | null };
  error?: MockAuthError;
};

export const mockFetch = jest.fn<FetchImplementation>();
export const mockGetSession = jest.fn<() => Promise<MockSessionResult>>();
export const mockGetUser = jest.fn<() => Promise<MockUserResult>>();
export const mockLogWarn = jest.fn();
export const mockAuthState = jest.fn<() => { user: { id: string } | null }>();
export const mockResolveTicket = jest.fn<() => Promise<string | null>>();
export const mockFetchEdgeEvents = jest.fn<() => Promise<unknown[] | null>>();
export const mockConfig = {
  MERCHANT_ID: '',
  MERCHANT_SLUG: 'ogabassey',
};

export const legacyQuizEventDefaults = {
  contractVersion: 1,
  maxAttempts: 1,
  mode: 'live',
  resultsPublishedAt: null,
  rulesVersion: null,
  timePerQuestionSeconds: 30,
  timeZone: 'Africa/Lagos',
} as const;

const originalFetch = global.fetch;
global.fetch = mockFetch;

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
      },
    },
  },
}));

jest.mock('@/lib/config', () => ({ CONFIG: mockConfig }));
jest.mock('@/services/quiz-edge-session', () => ({
  resolveActiveQuizEdgeTicket: mockResolveTicket,
}));
jest.mock('@/services/quiz-edge-events', () => ({
  fetchQuizEventsFromEdge: mockFetchEdgeEvents,
}));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: { getState: mockAuthState },
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      getUser: mockGetUser,
    },
  },
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: mockLogWarn,
  }),
}));

export const mockExpoConstants = require('expo-constants').default as {
  expoConfig?: { extra?: Record<string, unknown> };
};

export const quizService = require('./quiz') as typeof import('./quiz');

export function resetQuizServiceMocks() {
  mockFetch.mockReset();
  mockGetSession.mockReset();
  mockGetUser.mockReset();
  mockLogWarn.mockReset();
  mockAuthState.mockReset().mockReturnValue({ user: null });
  mockResolveTicket.mockReset();
  mockFetchEdgeEvents.mockReset();
  mockExpoConstants.expoConfig = {
    extra: {
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
    },
  };
  // The service takes the user id from the stored session; getUser is kept
  // mocked only so tests can assert that it is never called.
  mockGetSession.mockResolvedValue({
    data: { session: { access_token: 'token-123', user: { id: 'user-1' } } },
  });
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mockConfig.MERCHANT_ID = '';
  mockConfig.MERCHANT_SLUG = 'ogabassey';
}

export function restoreQuizServiceGlobals() {
  global.fetch = originalFetch;
}
