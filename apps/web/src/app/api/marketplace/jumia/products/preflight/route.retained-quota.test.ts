import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getMerchant: vi.fn(),
  toUserAccess: vi.fn(),
  hasPermission: vi.fn(),
  featureGate: vi.fn(),
  csrf: vi.fn(),
  forIntegration: vi.fn(),
  bind: vi.fn(),
  getAllCategories: vi.fn(),
  getAllBrands: vi.fn(),
  getAttributeSet: vi.fn(),
  digest: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) => mocks.authenticate(...args),
  hasPermission: (...args: unknown[]) => mocks.hasPermission(...args),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) => mocks.getMerchant(...args),
  toUserAccess: (...args: unknown[]) => mocks.toUserAccess(...args),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: (...args: unknown[]) =>
    mocks.featureGate(...args),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mocks.csrf(...args),
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: {
    forIntegration: (...args: unknown[]) => mocks.forIntegration(...args),
  },
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: mocks.bind,
}));
vi.mock('@/lib/jumia/catalog', () => ({
  getAllCategories: (...args: unknown[]) => mocks.getAllCategories(...args),
  getAllBrands: (...args: unknown[]) => mocks.getAllBrands(...args),
  getAttributeSet: (...args: unknown[]) => mocks.getAttributeSet(...args),
}));
vi.mock('@/lib/jumia/product-preflight-digest', () => ({
  computeJumiaProductPreflightDigest: (...args: unknown[]) =>
    mocks.digest(...args),
}));

const { POST } = await import('./route');

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const INTEGRATION_ID = '00000000-0000-4000-8000-000000000002';
const SELECTION_ID = '00000000-0000-4000-8000-000000000003';
const CATEGORY_ID = '00000000-0000-4000-8000-000000000004';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000005';
const ATTRIBUTE_SET_ID = '00000000-0000-4000-8000-000000000006';
const IMAGE_ID = '00000000-0000-4000-8000-000000000007';
const USER_ID = 'user-id';

function requestBody() {
  return {
    merchantId: MERCHANT_ID,
    integrationId: INTEGRATION_ID,
    businessClientCode: 'NG-RETAIL',
    selectionId: SELECTION_ID,
    sourceCategoryId: CATEGORY_ID,
    sourcePage: { page: 1, limit: 50 },
    products: [{ productId: PRODUCT_ID, sourceVersion: 'a'.repeat(64) }],
    mappings: [
      {
        productId: PRODUCT_ID,
        category: { code: 123, name: 'Gaming / Consoles' },
        brand: { code: 456, name: 'Nintendo' },
        attributeSetId: ATTRIBUTE_SET_ID,
        attributes: {},
        bullets: [
          'Play at home and on the go',
          'Vibrant OLED screen',
          'Comfortable handheld controls',
          'Connects to a television',
        ],
        categoryConfirmed: true,
      },
    ],
  };
}

function sourceProjection() {
  return {
    contractVersion: 1,
    product: {
      id: PRODUCT_ID,
      merchantId: MERCHANT_ID,
      status: 'active',
      hasVariants: false,
      variantModel: null,
      updatedAt: '2026-10-01T00:00:00Z',
      name: 'Nintendo Switch OLED Console',
      description: 'A handheld gaming console with an OLED display.',
      sku: 'SWITCH-OLED',
      exportImages: [],
      price: 300,
      stock: 5,
      stockQuantity: 5,
      manageStock: true,
      inventoryTrackingPolicy: 'off',
      inventoryAnchorVariantId: null,
      condition: 'new',
      weightValue: 0.5,
      weightUnit: 'kg',
      categoryId: CATEGORY_ID,
    },
    categoryMemberships: [{ id: CATEGORY_ID, name: 'Gaming', isActive: true }],
    variants: [],
    images: [
      {
        id: IMAGE_ID,
        variantId: null,
        status: 'verified',
        verifiedUrl: 'https://images.example.test/console.jpg',
        verifiedFormat: 'jpg',
        isPrimary: true,
        position: 0,
        verifiedAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
      },
    ],
  };
}

function pageData(overrides: Record<string, unknown> = {}) {
  return {
    contractVersion: 1,
    selectionId: SELECTION_ID,
    sourceCategoryId: CATEGORY_ID,
    total: 1,
    page: 1,
    limit: 50,
    totalPages: 1,
    products: [
      {
        id: PRODUCT_ID,
        ordinal: 1,
        capturedSourceVersion: 'a'.repeat(64),
        currentSourceVersion: 'a'.repeat(64),
        available: true,
        unavailableReason: null,
        product: sourceProjection(),
      },
    ],
    ...overrides,
  };
}

function makeRequest(body: unknown) {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/preflight',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

function setupAuthorized() {
  const rpc = vi.fn().mockResolvedValue({ data: pageData(), error: null });
  const supabase = { rpc, from: vi.fn() };
  const client = {
    integrationId: INTEGRATION_ID,
    merchantId: MERCHANT_ID,
    shopId: 'shop-1',
    countryCode: 'NG',
    marketplaceKey: 'jumia-ng',
    request: vi.fn(),
    getShops: vi.fn().mockResolvedValue([
      {
        id: 'shop-1',
        name: 'Synthetic Shop',
        email: 'shop@example.test',
        businessClients: [
          {
            code: 'NG-RETAIL',
            name: 'Nigeria Retail',
            countryCode: 'NG',
            countryName: 'Nigeria',
            status: 'active',
            shortCode: 'NG',
          },
        ],
      },
    ]),
  };
  mocks.authenticate.mockResolvedValue({
    user: { id: USER_ID },
    supabase,
    error: null,
  });
  mocks.getMerchant.mockResolvedValue({ merchantId: MERCHANT_ID });
  mocks.toUserAccess.mockReturnValue({ merchantId: MERCHANT_ID });
  mocks.hasPermission.mockReturnValue(true);
  mocks.featureGate.mockResolvedValue(null);
  mocks.csrf.mockResolvedValue({ valid: true });
  mocks.forIntegration.mockResolvedValue(client);
  mocks.getAllCategories.mockResolvedValue([
    {
      code: 123,
      name: 'Gaming / Consoles',
      completePath: 'Gaming / Consoles',
      hasChildren: false,
      attributeSet: { sid: ATTRIBUTE_SET_ID, name: 'Gaming' },
    },
  ]);
  mocks.getAllBrands.mockResolvedValue([{ code: 456, name: 'Nintendo' }]);
  mocks.getAttributeSet.mockResolvedValue({ attributes: [] });
  mocks.digest.mockReturnValue(`jumia-preflight-v1:${'a'.repeat(64)}`);
  return { rpc, supabase, client };
}

describe('Jumia canonical product preflight retained quota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bind.mockReset();
  });

  it('returns unavailable without deriving a preview when retained shop admission is denied', async () => {
    const { client, supabase } = setupAuthorized();
    const request = makeRequest(requestBody());
    mocks.bind.mockImplementationOnce(() => {
      client.getShops.mockRejectedValueOnce(
        new JumiaRetainedTransportError({
          phase: 'not-sent',
          reason: 'admission',
        })
      );
      return true;
    });

    const response = await POST(request);

    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('products');
    expect(mocks.bind).toHaveBeenCalledWith(
      client,
      'product-preflight',
      request.signal
    );
    expect(client.getShops).toHaveBeenCalledOnce();
    expect(mocks.getAllCategories).not.toHaveBeenCalled();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('rejects an integration object that does not match the requested active integration identity', async () => {
    const { rpc, client } = setupAuthorized();
    mocks.forIntegration.mockResolvedValueOnce({
      ...client,
      integrationId: '00000000-0000-4000-8000-000000000008',
    });
    expect((await POST(makeRequest(requestBody()))).status).toBe(409);
    expect(mocks.bind).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
