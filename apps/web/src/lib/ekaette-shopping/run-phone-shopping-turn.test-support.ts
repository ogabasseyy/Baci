import { beforeEach, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

const mock = vi.hoisted(() => ({
  plan: vi.fn(),
  search: vi.fn(),
  lookup: vi.fn(),
  snapshot: vi.fn(),
  admit: vi.fn(),
  research: vi.fn(),
}));
vi.mock('./plan-shopping-turn', () => ({ planShoppingTurn: mock.plan }));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: mock.admit,
}));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mock.research,
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mock.search,
  handleGetProductDetails: mock.lookup,
}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mock.snapshot,
}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: vi.fn() }));
const merchantId = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const tenant = {
  merchantId,
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
const item = {
  id,
  name: 'iPhone 15',
  slug: 'iphone-15',
  price: 450000,
  category: 'Phones',
};
const plan = {
  intent: 'lookup',
  targets: [{ model: 'iPhone 15', storage: [], colors: [], conditions: [] }],
  priority: 'price',
  budget: null,
};
const user = (content: string) => ({ role: 'user' as const, content });
const options = () => ({
  tenant,
  deadlineMs: Date.now() + 12000,
  signal: new AbortController().signal,
});
function snapshot(price: number) {
  return {
    status: 'found',
    value: {
      kind: 'product',
      product: {
        ...item,
        price,
        merchant_id: merchantId,
        status: 'active',
        manage_stock: true,
        stock_quantity: 2,
        stock: 2,
        has_variants: false,
        has_condition_offers: false,
        product_variants: [],
      },
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.admit.mockResolvedValue('allowed');
  mock.research.mockResolvedValue(null);
  mock.plan.mockResolvedValue(plan);
  mock.search.mockResolvedValue({
    products: [
      {
        ...item,
        brand: 'Apple',
        description: null,
        stock: 2,
        status: 'active',
        has_variants: false,
        image_url: null,
        manage_stock: true,
      },
    ],
  });
  mock.lookup.mockImplementation(async () => (await mock.search()).products[0]);
  mock.snapshot.mockResolvedValue(snapshot(450000));
});

export const phoneTurnFixture = {
  id,
  item,
  merchantId,
  mock,
  options,
  plan,
  snapshot,
  tenant,
  user,
};
