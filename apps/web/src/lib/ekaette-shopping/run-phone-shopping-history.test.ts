import { beforeEach, expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

const mock = vi.hoisted(() => ({
  plan: vi.fn(),
  snapshot: vi.fn(),
  admit: vi.fn(),
}));
vi.mock('./plan-shopping-turn', () => ({ planShoppingTurn: mock.plan }));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: mock.admit,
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
  mock.snapshot.mockResolvedValue({
    status: 'found',
    value: { kind: 'product', product: item },
  });
});

it.each([
  'Show me a factory-sealed iPhone 15',
  'Show me an iPhone 15 with no scratches on the corners',
])('withholds stock for a planner-identified requirement in %s', async (request) => {
  mock.plan.mockResolvedValue({ ...plan, unverifiedRequirements: true });
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(request)],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  expect(first?.reply.events).toEqual([]);
  expect(mock.snapshot).not.toHaveBeenCalled();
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

it.each([
  'denied',
  'planner unavailable',
])('remembers an unverified requirement when the planner is %s', async (failure) => {
  mock.plan.mockResolvedValueOnce({ ...plan, unverifiedRequirements: true });
  const question = user(
    'Show me an iPhone 15 with no scratches on the corners'
  );
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [question],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  if (failure === 'denied') mock.admit.mockResolvedValue('denied');
  else mock.plan.mockResolvedValue(null);

  for (const history of [[question], []]) {
    const turn = await runPhoneShoppingTurn({
      ...options(),
      legacyFallback: true,
      prior: first?.state,
      messages: [...history, user('How much is it?')],
    });
    expect(turn?.reply.text).toContain('couldn’t verify');
    expect(turn?.reply.events).toEqual([]);
    expect(turn?.state?.targets[0].unverifiedRequirements).toBe(true);
  }
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('keeps the selected budget in the fallback after the transcript is trimmed', async () => {
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Show me an iPhone 15 under ₦400,000')],
  });
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: first?.state,
    messages: [user('How much is it?')],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
  expect(turn?.reply.text).toContain('₦400,000');
});

it('applies a currency-only reply to the selected phone without sending it to the contact flow', async () => {
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user('₦1,000,000')],
  });
  expect(turn?.state?.budget?.amount).toBe(1_000_000);
  expect(turn?.reply.text).toContain('₦450,000');
});

it('retries a saved phone selection after a failed catalog check', async () => {
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user('Try again')],
  });
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.state?.targets[0].model).toBe('iphone 15');
});

it('lets the general assistant handle a technical question if research is unavailable', async () => {
  mock.admit.mockResolvedValue('denied');
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      legacyFallback: true,
      messages: [user('Can the iPhone 15 charge without a cable?')],
    })
  ).resolves.toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('does not send accessories or personal details to the shopping planner', async () => {
  for (const message of [
    'Is an iPhone 15 cover available?',
    'My email is shopper@example.invalid',
  ]) {
    await expect(
      runPhoneShoppingTurn({
        ...options(),
        prior: { version: 1, targets: plan.targets, budget: null },
        messages: [user(message)],
      })
    ).resolves.toBeNull();
  }
  expect(mock.plan).not.toHaveBeenCalled();
});

it('honors a clear shopper budget even if the planner proposes a higher amount', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    budget: { currency: 'NGN', amount: 700000, exclusive: true },
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Can I buy an iPhone 15 under ₦400,000?')],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
});

it.each([
  'Thanks!',
  'Okay, noted',
  'Who won the match yesterday?',
  'Who played in the new season?',
  'Is the stock market open?',
  'What is a blue whale?',
])('does not spend the shopping quota on %s after a phone discussion', async (latest) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: { version: 1, targets: plan.targets, budget: null },
    messages: [user('Show me an iPhone 15'), user(latest)],
  });

  expect(turn).toBeNull();
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  'Why?',
  'Purple please',
  'Why would you pick that one?',
  'Any cheaper ones?',
  'Should I get it?',
  'I want it in blue',
])('allows a short shopping follow-up about the selected phone: %s', async (latest) => {
  await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user(latest)],
  });

  expect(mock.admit).toHaveBeenCalledTimes(2);
  expect(mock.plan).toHaveBeenCalledOnce();
});
