import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const {
  mock,
  options,
  user,
  plan,
  orchestrateShoppingTurn,
  prior,
  request,
  target,
} = shoppingTurnFixture;
it('a proposal which failed validation cannot change what the shopper cares about', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    priority: 'stock',
    targets: [{ ...target, anchor: 'saved', reference: 0, storage: [512] }],
  });
  const result = await orchestrateShoppingTurn({
    ...request('Can I still get it?'),
    prior: {
      ...prior,
      priority: 'camera',
      journey: { situation: 'need_now', creditDeclined: false },
    },
  });
  expect(result?.state?.priority).toBe('camera');
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it.each([
  'ogabassey',
  'other',
])('checks unit health policy for %s independently of endurance', async (merchantSlug) => {
  const input = options();
  mock.plan.mockResolvedValue({
    ...plan,
    priority: 'battery',
    unitHealth: 'question',
    targets: [{ ...plan.targets[0], anchor: 'named', conditions: ['used'] }],
  });
  const result = await orchestrateShoppingTurn({
    ...input,
    tenant: { ...input.tenant, merchantSlug },
    messages: [user('What is the battery health of a used iPhone 15?')],
  });
  expect(result?.reply.text).toMatch(/unit/i);
  if (merchantSlug === 'ogabassey')
    expect(result?.reply.text).toContain('85% to 95%');
  else expect(result?.reply.text).not.toContain('85%');
  expect(result?.state?.targets[0].conditions).toEqual(['used']);
  expect(mock.research).not.toHaveBeenCalled();
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('does not claim a unit meets an unverified threshold', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    priority: 'battery',
    unitHealth: 'requirement',
    targets: [
      {
        ...target,
        anchor: 'saved',
        reference: 0,
        conditions: ['used'],
        storage: [],
        colors: [],
      },
    ],
  });
  const result = await orchestrateShoppingTurn(
    request('I need at least ninety percent on the used one')
  );
  expect(result?.state?.targets[0].unverifiedRequirements).toBe(true);
  expect(result?.reply.text).toContain('85% to 95%');
  expect(result?.reply.events).toHaveLength(0);
});
it('keeps the comparison and soft recommendation on an unchanged unit condition question', async () => {
  const first = { ...target, conditions: ['used' as const] };
  const saved = {
    ...prior,
    targets: [first, { ...target, model: 'iphone 13' }],
    suggestion: { index: 0, gb: 128 },
    priority: 'camera' as const,
  };
  mock.plan.mockResolvedValue({
    ...plan,
    priority: 'battery',
    unitHealth: 'question',
    targets: [
      { ...target, anchor: 'saved', reference: 0, colors: [], storage: [] },
    ],
  });
  const result = await orchestrateShoppingTurn({
    ...request('And the battery health on that first one?'),
    prior: saved,
  });
  expect(result?.state).toMatchObject(saved);
  expect(result?.reply.text).toContain('85% to 95%');
});
it('answers a combined price and unit-health question with verified listings', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    priority: 'price',
    unitHealth: 'question',
    targets: [{ ...plan.targets[0], anchor: 'named', conditions: ['used'] }],
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [
      user('What is the price and battery health of the used iPhone 15?'),
    ],
  });
  expect(result?.reply.text).toContain('85% to 95%');
  expect(mock.snapshot).toHaveBeenCalledOnce();
  expect(mock.research).not.toHaveBeenCalled();
  expect(result?.reply.text).toMatch(
    /₦|not listed|isn’t listed|couldn’t verify|couldn’t confirm/i
  );
});
it('preserves the order and merchant identity of catalog discovery for follow-ups', async () => {
  const tools = await import('@/app/api/chat/fast-catalog-flow');

  const phones = ['iPhone 12', 'iPhone 15', 'iPhone 13'].map((name, i) => ({
    id: `${[3, 2, 4][i]}2222222-2222-4222-8222-222222222222`,
    name,
    brand: null,
    slug: null,
    category: 'Phones',
    price: 1,
    stock: 1,
    manageStock: true,
    imageUrl: null,
    hasVariants: false,
    description: null,
  }));
  const catalog = vi.spyOn(tools, 'tryFastCatalogChat').mockResolvedValueOnce({
    text: 'Available phones',
    events: [
      {
        type: 'present_products',
        title: 'Phones',
        intent: 'discover',
        products: phones,
      },
    ],
    catalogChecked: true,
  });
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'discover',
      targets: [],
    });
    const discovery = await orchestrateShoppingTurn({
      ...options(),
      messages: [user('Show me some phones')],
    });
    expect(discovery?.checkpoint).toMatch(/^ek1/);
    mock.plan.mockResolvedValueOnce({
      ...plan,
      targets: [{ ...plan.targets[0], anchor: 'saved', reference: 1 }],
    });
    const result = await orchestrateShoppingTurn({
      ...options(),
      messages: [user('How much is the second one?')],
      checkpoint: discovery?.checkpoint,
    });
    expect(result?.reply.text).toContain('₦450,000');
    expect(result?.state?.productIds?.[0]).toBe(phones[1].id);
  } finally {
    catalog.mockRestore();
  }
});
