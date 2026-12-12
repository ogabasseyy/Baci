import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { POST } from './route';

const { mockBind, mockForIntegration, mockGetAllProducts, mockSupabase } =
  vi.hoisted(() => ({
    mockBind: vi.fn(),
    mockForIntegration: vi.fn(),
    mockGetAllProducts: vi.fn(),
    mockSupabase: { from: vi.fn() },
  }));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn().mockResolvedValue({
    user: { id: 'u1' },
    error: null,
    supabase: mockSupabase,
  }),
  getUserAccess: vi.fn().mockResolvedValue({
    merchantId: '00000000-0000-4000-8000-000000000001',
    role: 'owner',
    isOwner: true,
    isStaff: false,
    permissions: {},
  }),
  hasPermission: vi.fn().mockReturnValue(true),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: mockForIntegration },
}));
vi.mock('@/lib/jumia/catalog', () => ({ getAllProducts: mockGetAllProducts }));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mockBind,
}));

const INT_ID = '00000000-0000-4000-8000-000000000099';

function makePostRequest(body: unknown) {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/import',
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function mockEligibleCurrency() {
  // If the denial is swallowed, the route can complete the empty import.
  mockSupabase.from.mockImplementation((table: string) => {
    const data =
      table === 'marketplace_integrations'
        ? { country_code: 'NG' }
        : table === 'merchants'
          ? { payout_currency: 'NGN' }
          : null;
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    };
  });
}

describe('Products Import POST retained quota', () => {
  it('does not return an empty import or persist products when the retained catalog call is denied', async () => {
    mockEligibleCurrency();
    const client = { shopId: 'shop1' };
    const request = makePostRequest({ integrationId: INT_ID });
    mockForIntegration.mockResolvedValue(client);
    mockGetAllProducts.mockResolvedValue([]);
    mockBind.mockImplementationOnce(() => {
      mockGetAllProducts.mockRejectedValueOnce(
        new JumiaRetainedTransportError({
          phase: 'not-sent',
          reason: 'admission',
        })
      );
      return true;
    });

    const response = await POST(request);

    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('summary');
    expect(mockBind).toHaveBeenCalledWith(
      client,
      'product-import',
      request.signal
    );
    expect(mockGetAllProducts).toHaveBeenCalledOnce();
    expect(mockSupabase.from).not.toHaveBeenCalledWith('products');
    expect(mockSupabase.from).not.toHaveBeenCalledWith(
      'jumia_product_mappings'
    );
  });
});
