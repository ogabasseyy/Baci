import { NextRequest } from 'next/server';
import { beforeEach, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockNotifyNegotiationResponse = vi
  .fn()
  .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
const mockNotifyGuestNegotiationResponseByEmail = vi
  .fn()
  .mockResolvedValue(undefined);
const mockLoggerError = vi.fn();

vi.mock('@/lib/negotiation-notifications', () => ({
  notifyGuestNegotiationResponseByEmail: (...args: unknown[]) =>
    mockNotifyGuestNegotiationResponseByEmail(...args),
  notifyNegotiationResponse: (...args: unknown[]) =>
    mockNotifyNegotiationResponse(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: (...args: unknown[]) => mockLoggerError(...args) },
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(),
  getUserAccess: vi.fn(),
  hasPermission: vi.fn(),
}));

const mockUser = { id: 'user-123' } as never;
const mockSupabase = {
  from: vi.fn(),
};
const updateCalls: { payload: unknown; eq: unknown[][] }[] = [];
const updateQueue: QueryResult[] = [];
const mockPendingCounter = vi.fn<() => Promise<QueryResult>>();

type QueryResult = {
  data: unknown;
  error: { code?: string; message: string } | null;
};

const validBody = {
  negotiationId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  status: 'accepted',
};

function createRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/negotiations/resolve', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      Cookie: 'csrf-token=valid-csrf-token',
      'x-csrf-token': 'valid-csrf-token',
    },
  });
}

function createUpdateChain(result: QueryResult, payload: unknown) {
  const eqCalls: unknown[][] = [];
  const chain: Record<string, unknown> = {};
  chain.eq = (...args: unknown[]) => {
    eqCalls.push(args);
    return chain;
  };
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.is = vi.fn().mockReturnValue(chain);
  chain.select = vi.fn().mockReturnValue(chain);
  chain.single = vi.fn().mockResolvedValue(result);
  // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are thenable.
  chain.then = (
    resolve: (value: QueryResult) => unknown,
    reject?: (reason?: unknown) => unknown
  ) => Promise.resolve(result).then(resolve, reject);
  updateCalls.push({ payload, eq: eqCalls });
  return chain;
}

function mockSupabaseUpdates(...results: QueryResult[]) {
  updateQueue.length = 0;
  updateQueue.push(...results);
  mockSupabase.from.mockImplementation((table: string) => {
    if (table !== 'negotiation_requests') {
      throw new Error(`Unexpected table ${table}`);
    }
    const pendingQuery = { eq: vi.fn(), maybeSingle: mockPendingCounter };
    pendingQuery.eq.mockReturnValue(pendingQuery);
    return {
      select: vi.fn().mockReturnValue(pendingQuery),
      update: vi.fn((payload: unknown) =>
        createUpdateChain(
          updateQueue.shift() ?? { data: null, error: null },
          payload
        )
      ),
    };
  });
}

async function setupAuth(options: {
  authenticated?: boolean;
  hasAccess?: boolean;
  merchantId?: string;
}) {
  const { authenticateApiRequest, getUserAccess, hasPermission } = await import(
    '@/lib/api-auth'
  );

  if (options.authenticated === false) {
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: null,
      error: 'No session',
      supabase: null,
    });
  } else {
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: mockUser,
      error: null,
      supabase: mockSupabase as never,
    });
  }

  if (options.hasAccess === false) {
    vi.mocked(getUserAccess).mockResolvedValue(null);
    vi.mocked(hasPermission).mockReturnValue(false);
  } else {
    vi.mocked(getUserAccess).mockResolvedValue({
      merchantId: options.merchantId ?? 'merchant-123',
      role: 'owner',
      permissions: {},
    } as never);
    vi.mocked(hasPermission).mockReturnValue(true);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mockNotifyNegotiationResponse.mockResolvedValue({
    sent: 1,
    failed: 0,
    errors: [],
  });
  mockNotifyGuestNegotiationResponseByEmail.mockResolvedValue(undefined);
  updateCalls.length = 0;
  updateQueue.length = 0;
  mockPendingCounter.mockReset().mockResolvedValue({
    data: { counter_offer: null },
    error: null,
  });
  mockCheckCsrfProtection.mockResolvedValue({ valid: true });
});

export {
  createRequest,
  mockCheckCsrfProtection,
  mockLoggerError,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockPendingCounter,
  mockSupabase,
  mockSupabaseUpdates,
  setupAuth,
  updateCalls,
  validBody,
};
