import './orchestrate-shopping-turn.test-support';
import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan, prior } =
  shoppingTurnFixture;

it('applies withdrawn unverified constraints once before listing products', async () => {
  const catalog = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce({ text: 'Checked', events: [] });
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'discover',
      targets: [],
      budget: null,
      continuesDecision: true,
      unverifiedRequirements: false,
    });
    const result = await orchestrateShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        targets: [],
        coaching: { priority: 'camera', unverifiedRequirements: true },
        budget: null,
      },
      messages: [
        user('Show all phones, that extra requirement no longer matters.'),
      ],
    });
    expect(catalog).toHaveBeenCalledOnce();
    expect(result?.state?.coaching?.unverifiedRequirements).toBe(false);
  } finally {
    catalog.mockRestore();
  }
});
it.each([
  'offline',
  'no-match',
  'cards',
])('keeps a bounded discovery inside the existing decision: %s', async (mode) => {
  const catalog = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce(
      mode === 'no-match'
        ? null
        : { text: 'Checked', events: [], unavailable: mode === 'offline' }
    );
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'discover',
      targets: [],
      budget: null,
      priority: null,
      continuesDecision: true,
    });
    const budget = { amount: 300000, currency: 'NGN', exclusive: true };
    const result = await orchestrateShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        targets: [],
        coaching: { priority: 'battery', researchFocus: 'endurance' },
        budget,
      },
      messages: [user('Show me available phones')],
    });
    expect(catalog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ continuingBudget: budget })
    );
    expect(result?.state?.budget).toEqual(budget);
    expect(result?.state?.coaching).toMatchObject({
      priority: 'battery',
      researchFocus: 'endurance',
    });
    if (mode === 'offline') expect(result?.reply.unavailable).toBe(true);
    if (mode === 'no-match') expect(result?.reply.unavailable).not.toBe(true);
  } finally {
    catalog.mockRestore();
  }
});
it.each([
  'price',
  'stock',
] as const)('keeps an independent %s request separate from an unfinished shortlist', async (action) => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const saved = {
    ...prior,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
    coaching: {
      missingDecisionInput: 'candidates' as const,
      priority: 'battery' as const,
      requirements: { storage: [256], conditions: ['used' as const] },
    },
  };
  const text = 'How much is the iPhone 15? This is a separate purchase.';
  const brief = shoppingBrief(
    text,
    'NGN',
    { action, priority: null, subject: null },
    saved
  );
  const result = bindRecoveryDecision(
    {
      intent: 'lookup',
      priority: action,
      budget: null,
      targets: [],
      continuesDecision: false,
    },
    brief,
    saved
  );
  expect(result.continuesDecision).toBe(false);
  expect(result.budget).toBeNull();
  expect(result.targets[0]?.storage).toEqual([]);
});
it('changes only the unconfirmed currency slot while collecting recommendation requirements', async () => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const hint = {
    action: 'recommend' as const,
    priority: 'camera' as const,
    subject: null,
  };
  const text = 'Which used blue 256GB phone should I buy under USD 500?';
  const brief = shoppingBrief(text, 'NGN', hint);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      { intent: 'recommend', budget: null, priority: 'camera', targets: [] },
      brief
    )
  );
  const question = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({ ...options(), messages: [user(text)] });
  });
  expect(question?.state?.coaching?.missingDecisionInput).toBe('budget');
  if (!question?.checkpoint) throw Error('No receipt');
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: question.checkpoint,
    messages: [
      { role: 'assistant', content: question.reply.text },
      user('400000'),
    ],
  });
  expect(next?.state).toMatchObject({
    budget: { amount: 400000, currency: 'NGN' },
    coaching: {
      objective: 'recommend',
      priority: 'camera',
      missingDecisionInput: 'candidates',
      requirements: { colors: ['blue'], storage: [256], conditions: ['used'] },
    },
  });
});
it('resumes a separate price question without inheriting an older shortlist', async () => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const saved = {
    ...prior,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
    coaching: {
      missingDecisionInput: 'candidates' as const,
      priority: 'battery' as const,
      requirements: { storage: [256], conditions: ['used' as const] },
    },
  };
  const text =
    'How much is the iPhone 15 under USD 500? This is a separate purchase.';
  const hint = { action: 'price' as const, priority: null, subject: null };
  const brief = shoppingBrief(text, 'NGN', hint, saved);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      {
        intent: 'lookup',
        priority: 'price',
        budget: null,
        targets: [],
        continuesDecision: false,
      },
      brief,
      saved
    )
  );
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({
      ...options(),
      messages: [user(text)],
      prior: saved,
    });
  });
  expect(first?.state?.coaching?.pendingLookup).toBe('price');
  expect(first?.state?.targets[0]).toMatchObject({
    model: 'iphone 15',
    storage: [],
    conditions: [],
  });
  expect(first?.state?.coaching?.requirements).toBeUndefined();
});
