import { NextRequest } from 'next/server';
import { vi } from 'vitest';

export const mockAuthenticateApiRequest = vi.fn();
export const mockCheckCsrfProtection = vi.fn();
export const mockResolveCustomerSavingsContext = vi.fn();
export const mockGetCustomerSavingsFeatureSettings = vi.fn();

export function getSavingsIdentifierParams(searchParams: URLSearchParams) {
  return {
    merchantId: searchParams.get('merchantId') ?? undefined,
    merchantSlug: searchParams.get('merchantSlug') ?? undefined,
  };
}

export function postRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'http://localhost:3000/api/storefront/customer/savings/goals',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

export function createProductQuery(result: {
  data: Record<string, unknown> | null;
  error: null | Record<string, unknown>;
}) {
  const query = {
    eq: vi.fn(() => query),
    maybeSingle: vi.fn().mockResolvedValue(result),
    select: vi.fn(() => query),
  };
  return query;
}

export const VARIANTS_RPC = 'get_storefront_product_variants';
const CREATE_RPC = 'create_customer_savings_goal';

export function createRoutedRpc({
  variantRows,
  create,
}: {
  variantRows: unknown;
  create: { data: unknown; error: unknown };
}) {
  return vi.fn((fn: string) => {
    if (fn === VARIANTS_RPC) {
      return Promise.resolve({ data: variantRows, error: null });
    }
    return Promise.resolve(create);
  });
}

export function createRpcCalls(rpc: ReturnType<typeof vi.fn>) {
  return rpc.mock.calls.filter(([fn]) => fn === CREATE_RPC);
}

export function simpleProductData() {
  return {
    condition: 'used',
    id: '00000000-0000-4000-8000-000000000101',
    images: ['https://cdn.example.com/iphone.jpg'],
    name: 'iPhone 13 Pro Max',
    price: '800000',
    variants: [],
  };
}

export function resetPostMocks() {
  vi.setSystemTime(new Date('2026-05-20T23:30:00Z'));
  vi.clearAllMocks();
  mockAuthenticateApiRequest.mockResolvedValue({
    error: null,
    supabase: { authScope: 'customer' },
    user: { email: 'jane@example.com', id: 'user-1' },
  });
  mockCheckCsrfProtection.mockResolvedValue({ response: null, valid: true });
  mockGetCustomerSavingsFeatureSettings.mockResolvedValue({
    autoDebitEnabled: true,
    paystackEnabled: true,
    savingsEnabled: true,
  });
}
