import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockResolveVtuCustomer = vi.fn();
const mockInitializePaystackTransaction = vi.fn();
const mockInitializeKorapayPayment = vi.fn();
const mockFrom = vi.fn();
const mockTransactionInsert = vi.fn();

vi.mock('@/env', () => ({
  env: {
    NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com',
    NODE_ENV: 'production',
  },
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(() =>
    Promise.resolve({ valid: true, response: null })
  ),
}));

vi.mock('@/lib/paystack', () => ({
  initializeTransaction: (...args: unknown[]) =>
    mockInitializePaystackTransaction(...args),
}));

vi.mock('@/lib/korapay', () => ({
  initializePayment: (...args: unknown[]) =>
    mockInitializeKorapayPayment(...args),
}));

vi.mock('@/lib/vtu-pending-transaction', () => ({
  resolveVtuCustomer: (...args: unknown[]) => mockResolveVtuCustomer(...args),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockFrom,
  })),
}));

import { POST } from './route';

const VALID_MERCHANT_ID = '00000000-0000-4000-8000-000000000001';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'http://localhost:3000/api/storefront/customer/wallet/top-up/initialize',
    {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}

interface MockMerchant {
  business_name: string;
  id: string;
  paystack_subaccount_code: string | null;
  slug: string;
}

interface MockSettings {
  korapay_enabled: boolean | null;
  paystack_enabled: boolean | null;
  preferred_local_gateway: string | null;
}

const defaultMerchant: MockMerchant = {
  business_name: 'Baci',
  id: 'merchant-1',
  paystack_subaccount_code: 'ACCT_123',
  slug: 'ogabassey',
};

const defaultSettings: MockSettings = {
  korapay_enabled: true,
  paystack_enabled: true,
  preferred_local_gateway: 'paystack',
};

function mockSupabaseTables({
  merchant = defaultMerchant,
  settings = defaultSettings,
  transactionError = null,
}: {
  merchant?: MockMerchant;
  settings?: MockSettings;
  transactionError?: { message: string } | null;
} = {}) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'merchants') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: merchant, error: null }),
          }),
        }),
      };
    }

    if (table === 'merchant_feature_settings') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: settings, error: null }),
          }),
        }),
      };
    }

    if (table === 'transactions') {
      return {
        insert: mockTransactionInsert.mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: transactionError ? null : { id: 'txn-1' },
              error: transactionError,
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };
    }

    throw new Error(`Unexpected table: ${table}`);
  });
}

describe('POST /api/storefront/customer/wallet/top-up/initialize', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticateApiRequest.mockResolvedValue({
      error: null,
      supabase: {},
      user: { email: 'customer@example.com', id: 'user-1' },
    });
    mockResolveVtuCustomer.mockResolvedValue({
      email: 'customer@example.com',
      first_name: 'Ada',
      id: 'customer-1',
      last_name: 'Lovelace',
      phone: '08012345678',
    });
    mockInitializePaystackTransaction.mockResolvedValue({
      authorization_url: 'https://paystack.com/pay/wallet',
    });
    mockInitializeKorapayPayment.mockResolvedValue({
      authorization_url: 'https://korapay.com/pay/wallet',
      checkout_url: 'https://korapay.com/pay/wallet',
    });
    mockSupabaseTables();
  });

  it('returns 401 when unauthenticated', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      error: 'Not authenticated',
      supabase: null,
      user: null,
    });

    const response = await POST(
      makeRequest({ amount: 1000, merchantSlug: 'ogabassey' })
    );

    expect(response.status).toBe(401);
  });

  it('returns 400 when initialize payload validation fails', async () => {
    const response = await POST(
      makeRequest({ amount: 'invalid', merchantSlug: 'ogabassey' })
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data).toMatchObject({
      error: 'Invalid input',
    });
    expect(data).toHaveProperty('details.fieldErrors.amount');
    expect(data.details.fieldErrors.amount).toEqual(
      expect.arrayContaining([expect.any(String)])
    );
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('returns 400 for malformed merchant ids before merchant lookup', async () => {
    const response = await POST(
      makeRequest({ amount: 2500, merchantId: 'not-a-uuid' })
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data).toMatchObject({
      error: 'Invalid input',
    });
    expect(data).toHaveProperty('details.fieldErrors.merchantId');
    expect(data.details.fieldErrors.merchantId).toEqual(
      expect.arrayContaining(['Merchant id must be a valid UUID'])
    );
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('does not route wallet deposits through an order-only Kora connection', async () => {
    vi.stubEnv('OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE', 'true');
    try {
      mockSupabaseTables({
        merchant: {
          ...defaultMerchant,
          id: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
        },
      });
      const response = await POST(
        makeRequest({
          amount: 2500,
          gateway: 'korapay',
          merchantSlug: 'ogabassey',
        })
      );
      expect(response.status).toBe(400);
      expect(mockTransactionInsert).not.toHaveBeenCalled();
      expect(mockInitializeKorapayPayment).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('charges the customer for shared Kora wallet fees and stores only the principal', async () => {
    mockSupabaseTables({
      settings: { ...defaultSettings, korapay_enabled: true },
    });
    const response = await POST(
      makeRequest({ amount: 2500, gateway: 'korapay', merchantSlug: 'example' })
    );
    expect(response.status).toBe(200);
    expect(mockInitializeKorapayPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        merchant_bears_cost: false,
        reference: expect.stringMatching(/^WAL-KC-/),
      })
    );
    expect(mockTransactionInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        platform_fee: 0,
        gateway: 'korapay',
        gateway_reference: expect.stringMatching(/^WAL-KC-/),
      })
    );
  });
  it('returns 400 for deliberate gateway-selection failures', async () => {
    mockSupabaseTables({
      merchant: { ...defaultMerchant, paystack_subaccount_code: null },
      settings: { ...defaultSettings, korapay_enabled: false },
    });

    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'korapay',
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data).toEqual({
      error: 'korapay is not enabled for wallet top-ups',
    });
    expect(mockInitializeKorapayPayment).not.toHaveBeenCalled();
  });

  it('uses gateway defaults when settings columns are null', async () => {
    mockSupabaseTables({
      settings: {
        korapay_enabled: null,
        paystack_enabled: null,
        preferred_local_gateway: null,
      },
    });

    const response = await POST(
      makeRequest({
        amount: 2500,
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      gateway: 'paystack',
      success: true,
    });
    expect(mockInitializePaystackTransaction).toHaveBeenCalledTimes(1);
    expect(mockInitializeKorapayPayment).not.toHaveBeenCalled();
  });

  it('initializes with merchantId when the storefront slug is unavailable or stale', async () => {
    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantId: VALID_MERCHANT_ID,
      })
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      gateway: 'paystack',
      success: true,
    });
    expect(mockInitializePaystackTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a requested korapay top-up when the korapay setting is null (opt-in)', async () => {
    // Korapay is opt-in (default OFF): a null/absent korapay_enabled must not
    // enable a Korapay wallet top-up, even when explicitly requested.
    mockSupabaseTables({
      settings: {
        korapay_enabled: null,
        paystack_enabled: true,
        preferred_local_gateway: null,
      },
    });

    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'korapay',
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('korapay is not enabled for wallet top-ups');
    expect(mockInitializeKorapayPayment).not.toHaveBeenCalled();
  });

  it('returns 500 without exposing upstream payment errors', async () => {
    mockInitializePaystackTransaction.mockRejectedValue(
      new Error('upstream secret failure')
    );

    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data).toEqual({
      error: 'Failed to initialize wallet top-up',
    });
  });

  it('returns 500 when transaction insert fails', async () => {
    mockSupabaseTables({
      merchant: { ...defaultMerchant, paystack_subaccount_code: null },
      transactionError: { message: 'insert failed' },
    });

    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data).toEqual({
      error: 'Failed to initialize wallet top-up',
    });
  });

  it('returns a wallet checkout payload for paystack', async () => {
    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantSlug: 'ogabassey',
      })
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      authorization_url: 'https://paystack.com/pay/wallet',
      gateway: 'paystack',
      success: true,
    });
    expect(mockInitializePaystackTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 250000,
        email: 'customer@example.com',
        metadata: expect.objectContaining({
          customer_id: 'customer-1',
          transaction_type: 'wallet_topup',
        }),
        subaccount: 'ACCT_123',
      })
    );
    expect(mockTransactionInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        merchant_amount: 0,
        platform_fee: 0,
        transaction_type: 'payment',
      })
    );
  });

  it('persists a sanitized returnTo into transaction metadata for the credit push', async () => {
    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantSlug: 'ogabassey',
        returnTo: '/utilities/airtime?repeatAmount=500',
      })
    );

    expect(response.status).toBe(200);
    expect(mockTransactionInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          return_to: '/utilities/airtime?repeatAmount=500',
          transaction_type: 'wallet_topup',
        }),
      })
    );
    expect(mockInitializePaystackTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          customer_email: 'customer@example.com',
          customer_id: 'customer-1',
          customer_name: 'Ada Lovelace',
          merchant_slug: 'ogabassey',
          transaction_type: 'wallet_topup',
        },
      })
    );
  });

  it.each([
    ['protocol-relative', '//evil.com'],
    // Open-redirect chain: an internal redirector that forwards its own returnTo.
    ['auth redirector chain', '/auth/callback?returnTo=//evil.com'],
    [
      'auth redirector with absolute nested value',
      '/auth/callback?returnTo=https://evil.com',
    ],
    ['nested redirect param', '/checkout?redirect=//evil.com'],
    ['non-resumable route', '/settings'],
  ])('drops a malicious returnTo (%s) instead of persisting it', async (_label, returnTo) => {
    const response = await POST(
      makeRequest({
        amount: 2500,
        gateway: 'paystack',
        merchantSlug: 'ogabassey',
        returnTo,
      })
    );

    expect(response.status).toBe(200);
    const insertedMetadata = (
      mockTransactionInsert.mock.calls.at(-1)?.[0] as {
        metadata?: Record<string, unknown>;
      }
    )?.metadata;
    expect(insertedMetadata).toBeDefined();
    expect(insertedMetadata && 'return_to' in insertedMetadata).toBe(false);
  });
});
