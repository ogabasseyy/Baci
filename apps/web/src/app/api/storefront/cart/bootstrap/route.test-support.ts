import { NextRequest } from 'next/server';
import { afterEach, beforeEach, vi } from 'vitest';
import { __resetCartQuotaStoreForTesting } from '@/lib/cart/request-context';
import { getCart } from '@/lib/cart/service';
import { POST } from './route';

vi.mock('@/lib/cart/scoped-client', () => ({
  createCartScopedClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/cart/service', () => ({ getCart: vi.fn() }));

export const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
export const TEST_SECRET = 'test-cart-session-secret-min-32-chars!!';

const mocks = vi.hoisted(() => ({
  alias: null as string | null,
  merchantError: null as unknown,
  merchantRows: [] as unknown[],
  rpcCalls: 0,
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({
            data: { premium_features: ['shared_cart'] },
            error: null,
          })),
        })),
      })),
    })),
    rpc: vi.fn(() => {
      mocks.rpcCalls += 1;
      return Promise.resolve({
        data: mocks.merchantRows,
        error: mocks.merchantError,
      });
    }),
  }),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: async () => mocks.alias,
}));

export function merchantRow(overrides: Record<string, unknown> = {}) {
  return {
    business_name: 'Oga Store',
    custom_domain: null,
    id: MERCHANT_ID,
    is_published: true,
    slug: 'ogabassey',
    ...overrides,
  };
}

const savedSecret = process.env.CART_SESSION_SECRET;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCart).mockResolvedValue({
    ok: true,
    cart: { state: 'active' },
  } as never);
  __resetCartQuotaStoreForTesting();
  mocks.alias = null;
  mocks.merchantError = null;
  mocks.merchantRows = [merchantRow()];
  mocks.rpcCalls = 0;
  process.env.CART_SESSION_SECRET = TEST_SECRET;
});

afterEach(() => {
  __resetCartQuotaStoreForTesting();
  if (savedSecret === undefined) {
    delete process.env.CART_SESSION_SECRET;
  } else {
    process.env.CART_SESSION_SECRET = savedSecret;
  }
});

export function postBootstrap(init: {
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
  noCsrf?: boolean;
}) {
  const headers: Record<string, string> = {
    ...(init.noCsrf
      ? {}
      : { 'x-csrf-token': 'csrf-1', cookie: 'csrf-token=csrf-1' }),
    ...init.headers,
  };
  return POST(
    new NextRequest(
      init.url ?? 'https://ogabassey.usebaci.com/api/storefront/cart/bootstrap',
      {
        body:
          init.rawBody ??
          (init.body === undefined ? undefined : JSON.stringify(init.body)),
        headers: {
          ...headers,
          'x-merchant-slug': 'ogabassey',
        },
        method: 'POST',
      }
    )
  );
}

export function cookieValue(
  setCookie: string | null,
  name: string
): string | null {
  if (!setCookie) return null;
  const prefix = `${name}=`;
  for (const part of setCookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  }
  return null;
}

export { mocks };
export const routePost = POST;
export const mockGetCart = vi.mocked(getCart);
