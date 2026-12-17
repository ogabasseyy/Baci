import { beforeEach, vi } from 'vitest';

const {
  mockFrom,
  mockCheckStorefrontOtpVerifyLockout,
  mockLoggerError,
  mockLoggerWarn,
  mockRecordStorefrontOtpVerifyFailure,
  mockResolveStorefrontAuthMerchant,
  mockResetStorefrontOtpVerifyFailures,
  mockRpc,
  mockUpdateUser,
  mockVerifyOtp,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockCheckStorefrontOtpVerifyLockout: vi.fn(),
  mockLoggerError: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockRecordStorefrontOtpVerifyFailure: vi.fn(),
  mockResolveStorefrontAuthMerchant: vi.fn(),
  mockResetStorefrontOtpVerifyFailures: vi.fn(),
  mockRpc: vi.fn(),
  mockUpdateUser: vi.fn(),
  mockVerifyOtp: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({
    auth: {
      updateUser: mockUpdateUser,
      verifyOtp: mockVerifyOtp,
    },
    from: mockFrom,
    rpc: mockRpc,
  })),
}));

vi.mock('@/lib/storefront-auth-abuse', () => ({
  checkStorefrontOtpVerifyLockout: (...args: unknown[]) =>
    mockCheckStorefrontOtpVerifyLockout(...args),
  recordStorefrontOtpVerifyFailure: (...args: unknown[]) =>
    mockRecordStorefrontOtpVerifyFailure(...args),
  resetStorefrontOtpVerifyFailures: (...args: unknown[]) =>
    mockResetStorefrontOtpVerifyFailures(...args),
}));

vi.mock('../resolve-storefront-auth-merchant', () => ({
  resolveStorefrontAuthMerchant: (...args: unknown[]) =>
    mockResolveStorefrontAuthMerchant(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
  },
}));

const merchant = {
  id: 'merchant-1',
  slug: 'ogabassey',
  business_name: 'Ogabassey',
};

export function makeRequest(body: Record<string, unknown>) {
  return new Request('https://example.com/api/storefront/auth/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function setupVerification() {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveStorefrontAuthMerchant.mockResolvedValue(merchant);
    mockCheckStorefrontOtpVerifyLockout.mockResolvedValue({
      locked: false,
      limit: 10,
      remaining: 10,
      resetTime: Date.now() + 86_400_000,
    });
    mockRecordStorefrontOtpVerifyFailure.mockResolvedValue({
      locked: false,
      limit: 10,
      remaining: 9,
      resetTime: Date.now() + 86_400_000,
    });
    mockResetStorefrontOtpVerifyFailures.mockResolvedValue(undefined);
    mockUpdateUser.mockResolvedValue({ error: null });
    mockRpc.mockResolvedValue({ data: 'customer-1', error: null });
    mockFrom.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            single: vi.fn().mockResolvedValue({
              data: {
                id: 'customer-1',
                email: 'customer@example.com',
                full_name: 'Customer',
                phone: null,
                saved_addresses: [],
                total_orders: 0,
                total_spent: 0,
              },
            }),
          })),
        })),
      })),
    });
  });
}

export {
  mockCheckStorefrontOtpVerifyLockout,
  mockFrom,
  mockLoggerError,
  mockLoggerWarn,
  mockRecordStorefrontOtpVerifyFailure,
  mockResetStorefrontOtpVerifyFailures,
  mockResolveStorefrontAuthMerchant,
  mockRpc,
  mockUpdateUser,
  mockVerifyOtp,
};
export async function POST(request: Request) {
  const route = await import('./route');
  return route.POST(request);
}
