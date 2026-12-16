import { beforeEach, expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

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

it.each([
  'denied',
  'unavailable',
])('answers from the catalog without paid calls when the shared budget is %s', async (verdict) => {
  mock.admit.mockResolvedValue(verdict);
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('What are the camera specs and price of the iPhone 15?')],
  });
  expect(mock.admit).toHaveBeenCalledWith(
    expect.stringMatching(/^ekaette-phone-shopping:/),
    merchantId,
    expect.any(Object)
  );
  expect(mock.plan).not.toHaveBeenCalled();
  expect(mock.research).not.toHaveBeenCalled();
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.reply.events[0]?.products).toMatchObject([{ id }]);
  expect(turn?.state?.productIds).toEqual([id]);
});

it('reloads the exact price on a stateful follow-up and keeps only verified catalog IDs', async () => {
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Show me iPhone 15')],
  });
  expect(first?.reply.text).toContain('₦450,000');
  expect(first?.state?.productIds).toEqual([id]);
  mock.snapshot.mockResolvedValueOnce(snapshot(480000));
  mock.plan.mockResolvedValueOnce({
    ...plan,
    targets: [{ ...plan.targets[0], reference: 0 }],
  });
  const second = await runPhoneShoppingTurn({
    ...options(),
    prior: first?.state,
    messages: [user('How much is that one?')],
  });
  expect(second?.reply.text).toContain('₦480,000');
  expect(second?.reply.events[0].products[0].price).toBe(480000);
  expect(mock.lookup).toHaveBeenCalledWith(
    { productId: id },
    tenant,
    expect.any(AbortSignal)
  );
});

it('searches across separate catalog rows when the shopper changes storage', async () => {
  const catalog = snapshot(495000);
  const larger = {
    ...catalog.value.product,
    id: '33333333-3333-4333-8333-333333333333',
    name: 'iPhone 15 512GB',
    slug: 'iphone-15-512gb',
    brand: 'Apple',
    description: null,
    image_url: null,
  };
  mock.search.mockResolvedValue({ products: [larger] });
  mock.snapshot.mockResolvedValue({
    ...catalog,
    value: { kind: 'product', product: larger },
  });
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], storage: [512], reference: 0 }],
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15', storage: [256] }],
      budget: null,
      productIds: [id],
    },
    messages: [user('Show me that phone in 512 GB instead')],
  });
  expect(mock.lookup).not.toHaveBeenCalled();
  expect(turn?.reply.text).toContain('₦495,000');
  expect(turn?.reply.events[0]?.products).toMatchObject([
    { slug: larger.slug, price: 495000 },
  ]);
  expect(turn?.state?.productIds).toEqual([larger.id]);
});

it('preserves unlimited inventory when the PDP shows zero counted units', async () => {
  const unlimited = snapshot(450000);
  mock.snapshot.mockResolvedValueOnce({
    ...unlimited,
    value: {
      ...unlimited.value,
      product: {
        ...unlimited.value.product,
        effective_policy: 'serialized_then_unlimited',
        stock_quantity: 0,
        stock: 0,
      },
    },
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Is the iPhone 15 in stock?')],
  });
  expect(turn?.reply.text).toContain('In stock');
  expect(turn?.reply.events[0]?.products).toMatchObject([
    { price: 450000, manageStock: false, stock: null },
  ]);
});

it.each([
  null,
  'Galaxy S24',
])('rechecks a stale product ID: %s', async (name) => {
  mock.lookup.mockResolvedValueOnce(name ? { ...item, name } : null);
  mock.plan.mockResolvedValueOnce({
    ...plan,
    targets: [{ ...plan.targets[0], reference: 0 }],
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      productIds: ['33333333-3333-4333-8333-333333333333'],
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user('How much is that one?')],
  });
  expect(mock.search).toHaveBeenCalledOnce();
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.state?.productIds).toEqual([id]);
});

it('withholds store availability if the requested network support is unverified', async () => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Do you have a 5G iPhone 15?')],
  });
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(turn?.reply.events).toEqual([]);
});

it('uses the exact native lookup when the planner asks to clarify a named phone', async () => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'clarify', targets: [] });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    legacyFallback: true,
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 14' }],
      budget: null,
    },
    messages: [user('Show me iPhone 15')],
  });
  expect(mock.search).toHaveBeenCalledOnce();
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.state?.productIds).toEqual([id]);
});

it('does not silently substitute a model selected by the planner for an explicit request', async () => {
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      messages: [user('Do you have an iPhone 16?')],
    })
  ).resolves.toBeNull();
  expect(mock.search).not.toHaveBeenCalled();
});

it('rejects an unsolicited extra model even when the named phone is present', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'recommend',
    targets: [plan.targets[0], { ...plan.targets[0], model: 'Galaxy S24' }],
  });
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      messages: [user('How much is iPhone 15?')],
    })
  ).resolves.toBeNull();
  expect(mock.search).not.toHaveBeenCalled();
});

it.each([
  ['iPhone 16', 'Samsung Galaxy S24'],
  ['Samsung Galaxy S24', 'iPhone 15'],
  ['iPhone 15'],
])('keeps all explicit comparison operands and their order: %j', async (...models) => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'recommend',
    targets: models.map((model) => ({ ...plan.targets[0], model })),
  });
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      messages: [user('Compare iPhone 15 and Samsung Galaxy S24')],
    })
  ).resolves.toBeNull();
  expect(mock.search).not.toHaveBeenCalled();
});

const cameraDiscussion = {
  admitted: true,
  plan: {
    ...plan,
    intent: 'lookup' as const,
    priority: 'camera' as const,
    technicalDiscussion: true,
  },
};
it('uses the grounded feature plan when the wording also sounds like a general topic', async () => {
  mock.research.mockResolvedValue({
    productName: 'iPhone 15',
    topic: 'camera specifications',
    source: 'https://support.apple.com/iphone',
    summary: 'Camera details confirmed.',
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('What’s new in the iPhone 15 camera?')],
    decision: cameraDiscussion,
  });
  expect(mock.research).toHaveBeenCalled();
  expect(turn?.reply.text).toContain('Camera details confirmed.');
  expect(turn?.state?.targets[0].conditions).toEqual([]);
});
it.each([
  'What’s new in the iPhone 15 warranty?',
  'What’s new in the iPhone 15 case?',
  'What’s new in the iPhone 15 repair service?',
])('keeps unsupported scope outside technical reasoning for %s', async (content) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(content)],
    decision: cameraDiscussion,
  });
  expect(turn).toBeNull();
  expect(mock.research).not.toHaveBeenCalled();
});
it('accepts an indirect technical question only for the matching saved model', async () => {
  const decision = {
    ...cameraDiscussion,
    plan: {
      ...cameraDiscussion.plan,
      targets: [{ ...plan.targets[0], reference: 0 }],
    },
  };
  const followUp = (model: string) =>
    runPhoneShoppingTurn({
      ...options(),
      messages: [user('What’s new in its camera?')],
      decision,
      prior: {
        version: 1,
        budget: null,
        targets: [{ ...plan.targets[0], model }],
      },
    });
  expect(await followUp('iphone 14')).toBeNull();
  expect(mock.research).not.toHaveBeenCalled();
  await followUp('iphone 15');
  expect(mock.research).toHaveBeenCalled();
});
