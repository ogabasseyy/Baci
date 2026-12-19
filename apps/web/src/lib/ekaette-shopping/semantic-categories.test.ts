import './orchestrate-shopping-turn.test-support';
import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user } = shoppingTurnFixture;

it.each([
  'compare',
  'recommend',
] as const)('resumes both operands of a %s request after correcting the currency', async (action) => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const text = 'Compare iPhone 12 128GB and iPhone 15 256GB under USD 500.';
  const hint = { action, priority: 'camera' as const, subject: null };
  const brief = shoppingBrief(text, 'NGN', hint);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      { intent: action, priority: 'camera', budget: null, targets: [] },
      brief
    )
  );
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({ ...options(), messages: [user(text)] });
  });
  expect(first?.state?.targets).toMatchObject([
    { model: 'iphone 12', storage: [128] },
    { model: 'iphone 15', storage: [256] },
  ]);
  if (!first?.checkpoint) throw Error('No receipt');
  const onDecision = vi.fn();
  const next = await orchestrateShoppingTurn({
    ...options(),
    onDecision,
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(onDecision).toHaveBeenCalledWith(action);
  expect(mock.plan).toHaveBeenCalledTimes(1);
  expect(mock.snapshot).toHaveBeenCalled();
  expect(next?.state?.budget?.amount).toBe(500000);
  expect(next?.state?.targets).toMatchObject([
    { model: 'iphone 12', storage: [128] },
    { model: 'iphone 15', storage: [256] },
  ]);
});

it('keeps a discovery limit when only displayed products survive the checkpoint', async () => {
  const { advanceCoaching } = await import('./advance-coaching');
  const budget = { amount: 270000, currency: 'NGN', exclusive: true };
  const origin = {
    version: 1 as const,
    targets: [],
    displayed: [
      { model: 'iphone 12', productId: 'aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb' },
    ],
    budget,
  };
  const current = {
    priority: null,
    intent: 'discover' as const,
    targets: [],
    continuesDecision: true,
    budget: null,
  };
  const advance = (
    changes: Partial<typeof current> & { clearBudget?: boolean } = {},
    category: 'phones' | 'laptops' = 'phones'
  ) =>
    advanceCoaching({ ...current, ...changes }, 'candidates', origin, {
      options: {},
      category,
    }).state;
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(
    'Show me gaming phones',
    'NGN',
    { action: 'stock', subject: null, priority: 'performance' },
    origin
  );
  const bound = bindRecoveryDecision(current, brief, origin);
  expect(bound.continuesDecision).toBe(true);
  expect(
    advance({ continuesDecision: bound.continuesDecision }).budget
  ).toEqual(budget);
  expect(advance().budget).toEqual(budget);
  expect(advance().displayed).toEqual(origin.displayed);
  expect(advance({ continuesDecision: false }).budget).toBeNull();
  expect(advance({ clearBudget: true }).budget).toBeNull();
  expect(advance({}, 'laptops').budget).toBeNull();
});

it.each([
  [
    'Compare the blue iPhone 13 and the red iPhone 14',
    [{ colors: ['blue'] }, { colors: ['red'] }],
  ],
  [
    'Compare 128GB iPhone 13 and 256GB iPhone 14',
    [{ storage: [128] }, { storage: [256] }],
  ],
  ['Compare iPhone 13 and iPhone 14 both under ₦500,000', [{}, {}]],
  ['Compare iPhone 13 and iPhone 14 each under ₦500,000', [{}, {}]],
] as const)('binds the complete comparison operands for %s', async (text, options) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(text, 'NGN', {
    action: 'compare',
    priority: null,
    subject: null,
  });
  expect(brief.models).toEqual(['iphone 13', 'iphone 14']);
  expect(brief.selections).toMatchObject(options);
  if (text.includes('under')) {
    expect(brief.budget).toEqual({
      amount: 500000,
      currency: 'NGN',
      exclusive: true,
    });
    expect(brief.requiresBudgetClarification).toBeFalsy();
  }
});
it.each([
  ['Which laptop should I buy for video editing?', 'laptops', 'performance'],
  ['Recommend a phone for photography under ₦300,000', 'phones', 'camera'],
  ['Can you recommend a phone for my mum?', 'phones', null],
] as const)('uses the goal separately from the catalogued identity for %s', async (text, category, priority) => {
  const { shoppingBrief, advisoryQuestion } = await import(
    './shopping-evidence'
  );
  const { usesMerchantLookup } = await import(
    '@/app/api/chat/recover-merchant-lookup'
  );
  const brief = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    priority,
    subject: null,
    categoryGoal: true,
  });
  expect(brief.category).toBe(category);
  expect(usesMerchantLookup(brief)).toBe(false);
  expect(advisoryQuestion(brief)).toMatchObject({ category, priority });
  expect(JSON.stringify(advisoryQuestion(brief))).not.toMatch(
    /mum|photography|video editing/
  );
  if (text.includes('₦')) expect(brief.budget?.amount).toBe(300000);
});

it.each([
  'nfc',
  'wireless_charging',
] as const)('projects the requested technical topic %s independently of ranking priority', async (topic) => {
  const { advisoryQuestion, shoppingBrief } = await import(
    './shopping-evidence'
  );
  const frame = {
    action: 'technical' as const,
    priority: null,
    subject: null,
    topic,
  };
  const question = advisoryQuestion(
    shoppingBrief(
      'Does the iPhone 13 support this for my midnight project?',
      'NGN',
      frame
    )
  );
  expect(question).toMatchObject({
    action: 'technical',
    topic,
    models: ['Candidate 1'],
  });
  expect(JSON.stringify(question)).not.toMatch(/midnight|iphone/i);
});

it.each([
  ['Do you have iPhone 15 dual SIM?', 'stock'],
  ['How much is the iPhone 15 with eSIM?', 'price'],
  ['Is the Galaxy S24 with a microSD card available?', 'stock'],
] as const)('keeps unverified capability requirements out of offer recovery: %s', async (text, action) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const result = shoppingBrief(text, 'NGN', {
    action,
    priority: null,
    subject: null,
  });
  expect(result.requiresOptionClarification).toBe(true);
});

it.each([
  'Recommend a tablet not under ₦500,000',
  'Recommend a laptop not below ₦500,000',
])('does not turn an excluded ceiling into the opposite budget for %s', async (text) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    categoryGoal: true,
    subject: null,
    priority: null,
  });
  expect(brief.budget).toBeUndefined();
  expect(brief.offerLimit).toBeUndefined();
  expect(brief.requiresBudgetClarification).toBe(true);
});

it.each([
  ['Recommend a laptop with 512GB storage for video editing', [512]],
  ['Recommend a 256GB laptop for my work', [256]],
  ['Recommend a laptop for editing. My other phone has 128GB.', []],
  ['Recommend a laptop for backing up my 256GB phone', []],
] as const)('keeps only storage attached to the category for %s', async (text, storage) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const result = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    priority: 'performance',
    subject: null,
    categoryGoal: true,
  });
  expect(result.options.storage).toEqual(storage);
});

it.each([
  ['nfc', 'wireless connectivity'],
  ['wireless_charging', 'battery and charging specifications'],
  ['usb_c', 'ports and connectors'],
] as const)('compiles the verified %s topic into technical research without a planner priority', async (topic, research) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveCatalogueAction } = await import('./resolve-shopping-action');
  const { compileResolvedAction } = await import('./compile-resolved-action');
  const text = 'Does the iPhone 13 support this feature?';
  const brief = shoppingBrief(text, 'NGN', {
    action: 'technical',
    priority: null,
    subject: null,
    topic,
  });
  const proposed = bindRecoveryDecision(
    { intent: 'lookup', priority: null, targets: [], budget: null },
    brief
  );
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const resolved = resolveCatalogueAction(
    asShoppingOperation(proposed),
    undefined,
    text,
    'NGN'
  );
  expect(resolved).toBeDefined();
  if (!resolved) throw new Error('missing research operation');
  const intent = compileResolvedAction(resolved.action, resolved.prior, text);
  expect(intent).toMatchObject({ outcome: 'technical', topic: research });
});
