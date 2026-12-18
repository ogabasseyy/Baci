import { NextRequest } from 'next/server';
import { beforeEach, vi } from 'vitest';

const mockNotifyNegotiationResponse = vi
  .fn()
  .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
const mockNotifyGuestNegotiationResponseByEmail = vi
  .fn()
  .mockResolvedValue(undefined);

vi.mock('@/lib/negotiation-notifications', () => ({
  notifyGuestNegotiationResponseByEmail: (...args: unknown[]) =>
    mockNotifyGuestNegotiationResponseByEmail(...args),
  notifyNegotiationResponse: (...args: unknown[]) =>
    mockNotifyNegotiationResponse(...args),
}));

const mockUser = { id: 'user-123' } as never;
const mockSupabase = {
  from: vi.fn(),
};

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(),
  getUserAccess: vi.fn(),
  hasPermission: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function createRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/negotiations/notify', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token',
    },
  });
}

function createCookieRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/negotiations/notify', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

const validBody = {
  negotiationId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
};

function mockSupabaseQuery(
  data: unknown,
  error: { message: string } | null = null
) {
  mockSupabase.from.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data, error }),
        }),
      }),
    }),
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
});

export {
  createCookieRequest,
  createRequest,
  mockNotifyGuestNegotiationResponseByEmail,
  mockNotifyNegotiationResponse,
  mockSupabase,
  mockSupabaseQuery,
  setupAuth,
  validBody,
};
