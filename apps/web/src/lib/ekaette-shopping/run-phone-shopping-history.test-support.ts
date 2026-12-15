import { beforeEach, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

const mock = vi.hoisted(() => ({
  plan: vi.fn(),
  snapshot: vi.fn(),
  admit: vi.fn(),
  research: vi.fn(),
}));
vi.mock('./plan-shopping-turn', () => ({ planShoppingTurn: mock.plan }));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mock.research,
}));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: mock.admit,
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: async () => ({ products: [item] }),
  handleGetProductDetails: async ({ productId }: { productId: string }) =>
    productId === item.id ? item : null,
}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mock.snapshot,
}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: vi.fn() }));

const merchantId = '11111111-1111-4111-8111-111111111111';
const item = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'iPhone 15',
  slug: 'iphone-15',
  price: 450000,
  category: 'Phones',
  brand: 'Apple',
  description: null,
  image_url: null,
  merchant_id: merchantId,
  status: 'active',
  manage_stock: true,
  stock_quantity: 2,
  stock: 2,
  has_variants: false,
  has_condition_offers: false,
  product_variants: [],
};
const tenant = {
  merchantId,
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
const options = () => ({
  tenant,
  deadlineMs: Date.now() + 12000,
  signal: new AbortController().signal,
});
const user = (content: string) => ({ role: 'user' as const, content });
const plan = {
  intent: 'lookup',
  targets: [{ model: 'iPhone 15', storage: [], colors: [], conditions: [] }],
  priority: 'price',
  budget: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mock.plan.mockResolvedValue(plan);
  mock.admit.mockResolvedValue('allowed');
  mock.research.mockResolvedValue(null);
  mock.snapshot.mockResolvedValue({
    status: 'found',
    value: { kind: 'product', product: item },
  });
});

export const phoneShoppingFixture = { item, mock, options, plan, user };
