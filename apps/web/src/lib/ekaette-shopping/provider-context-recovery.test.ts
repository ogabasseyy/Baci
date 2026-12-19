import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  interpreted,
  planShoppingTurn,
  providers,
  run,
} from './provider-context.test-support';

it('gives an authorized primary provider consistent instructions and primary input on a mixed chain', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  vi.stubEnv('META_MODEL_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'My long trips need a phone that lasts' },
    ],
    timeoutMs: 4800,
  });
  const req = run.mock.lastCall?.[0];
  expect(req.promptForProvider('meta:test')).toBe(
    req.promptForProvider('openai:test')
  );
  expect(req.systemForProvider('meta:test')).toBe(
    req.systemForProvider('openai:test')
  );
});
it('keeps the actual model name out of recovery planning even for a leading handle', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'iphone13 is my Instagram username. Which phone should I buy?',
      },
    ],
    timeoutMs: 4800,
  });
  expect(run.mock.lastCall?.[0].promptForProvider('google:test')).not.toMatch(
    /iphone|instagram/i
  );
});
it('retains laptop coaching independently of phone selections across turns', async () => {
  const { decisionEvidence } = await import('./shopping-evidence');
  const { advanceCoaching } = await import('./advance-coaching');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const budget = { amount: 600000, currency: 'NGN', exclusive: true };
  const plan = {
    intent: 'clarify',
    priority: 'performance',
    budget,
    targets: [],
  } as const;
  const first = advanceCoaching(
    { ...plan, targets: [] },
    'candidates',
    undefined,
    decisionEvidence('Show me laptops under ₦600k', 'NGN')
  );
  expect(first.state.coaching).toMatchObject({
    category: 'laptops',
    priority: 'performance',
  });
  const next = bindRecoveryDecision(
    { ...plan, budget: null, targets: [], continuesDecision: true },
    shoppingBrief(
      'Which laptop would you recommend?',
      'NGN',
      { action: 'recommend', priority: 'performance', subject: null },
      first.state
    ),
    first.state
  );
  expect(next.continuesDecision).toBe(true);
  expect(next.missingDecisionInput).not.toBe('budget');
});
describe('recovery execution from the current shopping frame', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
    run.mockResolvedValue({
      providerName: 'google:test',
      object: { intent: 'discover', targets: [], budget: null, priority: null },
    });
  });
  it.each([
    'How much is the iPhone 13 under USD 500?',
    'iPhone 13 under ₦400k or under ₦500k',
  ])('never loosens an unresolved ceiling on %s', async (content) => {
    const result = await providers.run(() => {
      providers.setAdvice({ action: 'price', priority: null, subject: null });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [{ role: 'user', content }],
      });
    });
    expect(result).toMatchObject({
      intent: 'clarify',
      targets: [],
      missingDecisionInput: 'budget',
    });
  });
  it.each([
    'phones',
    'tablets',
    'laptops',
  ])('browses %s when availability is requested', async (category) => {
    const result = await providers.run(() => {
      providers.setAdvice({ action: 'stock', priority: null, subject: null });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [
          { role: 'user', content: `What ${category} do you have in stock?` },
        ],
      });
    });
    expect(result?.intent).toEqual('discover');
  });
  it('binds a finish to the saved second target even if the planner says it is unchanged', async () => {
    const prior = {
      version: 1 as const,
      targets: ['iphone 12', 'iphone 13'].map((model) => ({
        model,
        colors: ['red'],
        conditions: [],
        storage: [128],
      })),
      budget: null,
    };
    run.mockResolvedValueOnce({
      providerName: 'google:test',
      object: {
        intent: 'lookup',
        priority: 'price',
        targets: [
          {
            anchor: 'saved',
            reference: 1,
            model: 'Candidate 2',
            storage: [],
            conditions: [],
            colors: [],
          },
        ],
        unchangedSelection: true,
        budget: null,
      },
    });
    const result = await providers.run(() => {
      providers.setAdvice({
        action: 'price',
        priority: null,
        subject: 'second',
      });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [
          { role: 'user', content: 'How much is the second one in blue?' },
        ],
        prior,
      });
    });
    expect(result).toMatchObject({
      intent: 'lookup',
      targets: [{ reference: 1, colors: ['blue'], model: 'iphone 13' }],
    });
  });
  it('carries the buying decision to the candidate answer on worker abstention', async () => {
    const prior = {
      version: 1 as const,
      targets: [],
      coaching: {
        objective: 'recommend' as const,
        priority: 'battery' as const,
        missingDecisionInput: 'candidates' as const,
      },
      budget: { currency: 'NGN', amount: 500000, exclusive: false },
    };
    run.mockResolvedValueOnce({
      providerName: 'google:test',
      object: {
        intent: 'recommend',
        continuesDecision: true,
        targets: [],
        budget: null,
        priority: null,
      },
    });
    const result = await providers.run(() =>
      planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [{ role: 'user', content: 'iPhone 12 or iPhone 13?' }],
        prior,
      })
    );
    expect(result).toMatchObject({
      intent: 'recommend',
      continuesDecision: true,
    });
  });
});
it('keeps a configuration verification issue separate from a buying interview', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  const answer = await providers.run(() => {
    providers.setAdvice({ action: 'price', priority: null, subject: null });
    return planShoppingTurn({
      messages: [
        { role: 'user', content: 'How much is the Galaxy S24 Ultra 16GB RAM?' },
      ],
      currency: 'NGN',
      timeoutMs: 4800,
    });
  });
  expect(answer).toMatchObject({
    intent: 'clarify',
    unverifiedRequirements: true,
  });
  expect(answer?.missingDecisionInput).toBeUndefined();
});
it.each([
  [false, null, []],
  [true, 400000, [256]],
  [undefined, 400000, [256]],
] as const)('applies a shortlist only for the same decision, continuation %s', async (continuesDecision, expectedLimit, storage) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: { currency: 'NGN', amount: 400000, exclusive: false },
    coaching: {
      objective: 'recommend' as const,
      priority: 'battery' as const,
      requirements: { storage: [256] },
      missingDecisionInput: 'candidates' as const,
    },
  };
  const text = 'iPhone 12 or iPhone 13?';
  const decision = bindRecoveryDecision(
    {
      intent: 'other',
      targets: [],
      priority: null,
      budget: null,
      continuesDecision,
    },
    shoppingBrief(text, 'NGN', undefined, prior),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(decision, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.plan.budget).toEqual(expectedLimit ? prior.budget : null);
  expect(resolved?.plan.priority).toBe(
    continuesDecision === false ? null : 'battery'
  );
  expect(resolved?.plan.intent).toBe(
    continuesDecision === false ? 'compare' : 'recommend'
  );
  expect(resolved?.query.map((t) => t.storage)).toEqual([storage, storage]);
});
