import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { PATCH, POST } from './route';

const mockForIntegration = vi.fn();
const mockBind = vi.fn();
const mockCreateOrder = vi.fn();
const mockUpdateOrder = vi.fn();

vi.mock('next/headers', () => ({ cookies: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      }),
    },
  })),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn().mockResolvedValue({
    merchantId: '00000000-0000-4000-8000-000000000001',
  }),
  toUserAccess: vi.fn().mockReturnValue({ role: 'owner' }),
}));
vi.mock('@/lib/api-auth', () => ({
  hasPermission: vi.fn().mockReturnValue(true),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: (...args: unknown[]) => mockBind(...args),
}));
vi.mock('@/lib/jumia/client', async () => {
  const { JumiaApiError, jumiaErrorResponse } = await vi.importActual<
    typeof import('@/lib/jumia/helpers')
  >('@/lib/jumia/helpers');
  return {
    JumiaApiError,
    jumiaErrorResponse,
    JumiaClient: {
      forIntegration: (...args: unknown[]) => mockForIntegration(...args),
    },
  };
});
vi.mock('@/lib/jumia/consignment', () => ({
  createConsignmentOrder: (...args: unknown[]) => mockCreateOrder(...args),
  updateConsignmentOrder: (...args: unknown[]) => mockUpdateOrder(...args),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/sanitize-core', () => ({
  sanitizeText: (value: string) => value,
}));

const integrationId = '00000000-0000-4000-8000-000000000099';
const createBody = {
  integrationId,
  businessClientCode: 'BC1',
  shippingDate: '2026-04-01',
  products: [{ sku: 'SKU1', quantity: 10 }],
};
const updateBody = {
  integrationId,
  purchaseOrderNumber: 'PO-1',
  isShipped: true,
};
const client = { shopId: 'shop1' };

function makeRequest(method: 'POST' | 'PATCH', body: unknown) {
  return new NextRequest('http://localhost/api/marketplace/jumia/consignment', {
    method,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockForIntegration.mockResolvedValue(client);
});

describe.each([
  {
    method: 'POST',
    run: POST,
    body: createBody,
    mutation: mockCreateOrder,
    scope: 'consignment-create',
    success: { purchaseOrderNumber: 'PO-123' },
    unknown:
      'Jumia did not confirm this consignment creation. Check Jumia before trying again.',
  },
  {
    method: 'PATCH',
    run: PATCH,
    body: updateBody,
    mutation: mockUpdateOrder,
    scope: 'consignment-update',
    success: { success: true },
    unknown:
      'Jumia did not confirm this consignment update. Check Jumia before trying again.',
  },
] as const)('consignment $method retained quota', ({
  method,
  run,
  body,
  mutation,
  scope,
  success,
  unknown,
}) => {
  it('binds the authorized client and the request signal to the operation', async () => {
    mutation.mockResolvedValueOnce(success);
    const request = makeRequest(method, body);

    const response = await run(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(success);
    expect(mockBind).toHaveBeenCalledWith(client, scope, request.signal);
  });

  it('reports an unknown outcome without replay or claiming success', async () => {
    mutation.mockRejectedValueOnce(
      new JumiaRetainedTransportError({
        phase: 'attempted',
        reason: 'transport',
      })
    );

    const response = await run(makeRequest(method, body));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: unknown });
    expect(mutation).toHaveBeenCalledTimes(1);
  });
});

it('does not bind retained quota when the create request names another marketplace', async () => {
  mockForIntegration.mockResolvedValueOnce({
    ...client,
    marketplaceKey: 'NG-RETAIL',
  });

  const response = await POST(
    makeRequest('POST', { ...createBody, businessClientCode: 'GH-RETAIL' })
  );

  expect(response.status).toBe(400);
  expect(mockCreateOrder).not.toHaveBeenCalled();
  expect(mockBind).not.toHaveBeenCalled();
});
