import { NextRequest } from 'next/server';
import { vi } from 'vitest';
import { executeMockSurvivalRpc } from './edge-cart-handoff-survival.rpc.test-support';

export const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
export const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
export const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
export const CART_ID = '44444444-4444-4444-8444-444444444444';
export const SOURCE_GRANT_ID = '55555555-5555-4555-8555-555555555555';
export const DEST_GRANT_ID = '66666666-6666-4666-8666-666666666666';
export const CHECKOUT_SESSION_ID = '77777777-7777-4777-8777-777777777777';
export const CLIENT_CREDENTIAL = '88888888-8888-4888-8888-888888888888';
export const TEST_SECRET = 'test-cart-session-secret-min-32-chars!!';
export const FUTURE_ISO = '2099-01-01T00:00:00.000Z';

export interface StoredSurvivalLine {
  id: string;
  productId: string;
  variantId: string;
  condition: 'new';
  options: Record<string, string>;
  quantity: number;
  unitPriceMinor: number;
}

export const survivalStore = {
  cartVersion: 0,
  handoff: null as { consumed: boolean; id: string; tokenHash: string } | null,
  lines: [] as StoredSurvivalLine[],
};

export function resetSurvivalStore(): void {
  survivalStore.cartVersion = 0;
  survivalStore.handoff = null;
  survivalStore.lines = [];
}

export function jsonNextRequest(
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  method = 'POST'
): NextRequest {
  return new NextRequest(url, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    method,
  });
}

export function extractCookieValue(
  setCookie: string | null,
  name: string
): string {
  const prefix = `${name}=`;
  for (const segment of (setCookie ?? '').split(/,(?=[^;]+=)/)) {
    for (const part of segment.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
    }
  }
  return '';
}

export function createStatefulSurvivalRpcClient() {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(() =>
            Promise.resolve({
              data: {
                feature_settings: { custom_storefront_edge_enabled: true },
                plan_expires_at: null,
                plan_tier: 'pro',
                premium_features: ['edge_anonymous_cart'],
              },
              error: null,
            })
          ),
        })),
      })),
    })),
    rpc: vi.fn((name: string, args?: Record<string, unknown>) =>
      Promise.resolve(executeMockSurvivalRpc(name, args))
    ),
  };
}
