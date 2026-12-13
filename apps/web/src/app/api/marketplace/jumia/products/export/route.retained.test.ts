import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const mockBind = vi.hoisted(() => vi.fn());
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mockBind,
}));

const { mockCreateProduct, mockDelete, mockForIntegration, mockUpdate } =
  vi.hoisted(() => ({
    mockCreateProduct: vi.fn(),
    mockDelete: vi.fn(),
    mockForIntegration: vi.fn(),
    mockUpdate: vi.fn(),
  }));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(async () => ({
    user: { id: 'u1' },
    error: null,
    supabase: { from },
  })),
  getMerchantIdForApiUser: vi
    .fn()
    .mockResolvedValue('00000000-0000-4000-8000-000000000001'),
  getUserAccess: vi.fn().mockResolvedValue({
    merchantId: '00000000-0000-4000-8000-000000000001',
  }),
  hasPermission: vi.fn().mockReturnValue(true),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/jumia/feeds', () => ({ createProduct: mockCreateProduct }));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: { forIntegration: mockForIntegration },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/sanitize-core', () => ({
  sanitizeText: (v: string) => v,
  stripHtmlTags: (v: string) => v,
}));

import { POST } from './route';

const INT_ID = '00000000-0000-4000-8000-000000000099';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000002';

const STORED_PRODUCT = {
  id: PRODUCT_ID,
  name: 'Stored Product',
  description: 'From database',
  price: 5000,
  sku: 'SKU-1',
  stock_quantity: 3,
  stock: 3,
  images: [{ url: 'https://cdn.example.com/stored.jpg' }],
  has_variants: false,
  status: 'active',
};

const VALID_BODY = {
  integrationId: INT_ID,
  productId: PRODUCT_ID,
  name: 'Client Product Name',
  brand: { code: 1, name: 'BrandX' },
  category: { code: 42 },
  variations: [{ sellerSku: 'SKU-1', price: 5000, currency: 'NGN' }],
};

function makePostRequest(body: unknown) {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/export',
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function from(table: string) {
  const rows: Record<string, unknown> = {
    marketplace_integrations: { country_code: 'NG' },
    merchants: { payout_currency: 'NGN' },
    products: STORED_PRODUCT,
    product_variants: [],
    jumia_product_mappings: [],
  };
  if (!Object.hasOwn(rows, table)) throw new Error('Unexpected export lookup');
  const result = { data: rows[table], error: null };
  const select = () => ({
    ...result,
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  });
  if (table !== 'jumia_product_mappings') return { select };

  const mutation = () => ({
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue({ error: null }),
    error: null,
  });
  return {
    select,
    insert: vi.fn().mockResolvedValue({ error: null }),
    delete: () => {
      const chain = mutation();
      mockDelete(chain);
      return chain;
    },
    update: (values: unknown) => {
      mockUpdate(values);
      return mutation();
    },
  };
}

describe('retained Jumia product export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      label: 'locally denied',
      failure: new JumiaRetainedTransportError({
        phase: 'not-sent',
        reason: 'admission',
      }),
      status: 503,
      deleteCount: 1,
      unknownCount: 0,
    },
    {
      label: 'attempted with no reliable acknowledgement',
      failure: new JumiaRetainedTransportError({
        phase: 'attempted',
        reason: 'transport',
      }),
      status: 502,
      deleteCount: 0,
      unknownCount: 1,
    },
  ])('preserves the export reservation fence when the selected create call is $label', async ({
    failure,
    status,
    deleteCount,
    unknownCount,
  }) => {
    const request = makePostRequest(VALID_BODY);
    const client = { shopId: 'shop1', marketplaceKey: 'default' };
    mockForIntegration.mockResolvedValue(client);
    mockCreateProduct.mockResolvedValue('feed-would-be-legacy');
    mockBind.mockImplementationOnce(() => {
      mockCreateProduct.mockRejectedValueOnce(failure);
      return true;
    });

    const response = await POST(request);

    expect(response.status).toBe(status);
    expect(await response.json()).not.toHaveProperty('feedId');
    expect(mockBind).toHaveBeenCalledWith(
      client,
      'product-export',
      request.signal
    );
    expect(mockCreateProduct).toHaveBeenCalledOnce();
    const pendingReleases = mockDelete.mock.calls
      .map(([chain]) => chain)
      .filter((chain) =>
        chain.eq.mock.calls.some(
          ([field, value]: unknown[]) =>
            field === 'sync_status' && value === 'pending'
        )
      );
    expect(pendingReleases).toHaveLength(deleteCount);
    for (const release of pendingReleases) {
      expect(release.eq).toHaveBeenCalledWith(
        'merchant_id',
        '00000000-0000-4000-8000-000000000001'
      );
      expect(release.eq).toHaveBeenCalledWith('product_id', PRODUCT_ID);
      expect(release.eq).toHaveBeenCalledWith('jumia_shop_id', 'shop1');
      expect(release.eq).toHaveBeenCalledWith('marketplace_key', 'default');
      expect(release.is).toHaveBeenCalledWith('last_feed_id', null);
      expect(release.in).toHaveBeenCalledWith('jumia_sku', ['SKU-1']);
    }
    expect(
      mockUpdate.mock.calls.filter(
        ([value]) =>
          value.sync_error === 'ambiguous_submission_requires_manual_resolution'
      )
    ).toHaveLength(unknownCount);
  });
});
