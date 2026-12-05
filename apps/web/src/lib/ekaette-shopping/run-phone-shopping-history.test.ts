import { beforeEach, expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

const mock = vi.hoisted(() => ({ plan: vi.fn(), snapshot: vi.fn() }));
vi.mock('./plan-shopping-turn', () => ({ planShoppingTurn: mock.plan }));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: async () => 'allowed',
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: async () => ({ products: [item] }),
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

beforeEach(() => {
  vi.resetAllMocks();
  mock.plan.mockResolvedValue({
    intent: 'lookup',
    targets: [{ model: 'iPhone 15', storage: [], colors: [], conditions: [] }],
    priority: 'price',
    budget: null,
  });
  mock.snapshot.mockResolvedValue({
    status: 'found',
    value: { kind: 'product', product: item },
  });
});

it.each([
  'Show me an unlocked iPhone 15',
  'Show me a used iPhone 15 with at least 90% battery health',
])('retains the unverified requirement from %s', async (request) => {
  const question = user(request);
  const followUp = user('How much is it?');
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [question],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  expect(first?.reply.events).toEqual([]);

  for (const input of [
    { messages: [question, followUp] },
    { prior: first?.state, messages: [followUp] },
  ]) {
    const turn = await runPhoneShoppingTurn({ ...options(), ...input });
    expect(turn?.reply.text).toContain('couldn’t verify');
    expect(turn?.reply.events).toEqual([]);
  }
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('retains a catalog budget from safe transcript history', async () => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [
      user('Show me an iPhone 15 under ₦400,000'),
      user('How much is it?'),
    ],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
});
