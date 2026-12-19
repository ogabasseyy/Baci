import { expect, it } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { recoveryCandidates, recoveryScope } from './bind-recovery-decision';

it('binds storage to its own model without relying on returned display order', () => {
  const brief = shoppingBrief(
    'Compare iPhone 13 128GB and iPhone 14 256GB',
    'NGN'
  );
  expect(recoveryCandidates(brief)).toMatchObject([
    { model: 'iphone 13', storage: [128] },
    { model: 'iphone 14', storage: [256] },
  ]);
  expect(
    recoveryScope(brief, {
      version: 1,
      budget: null,
      targets: [],
      coaching: { category: 'laptops', priority: null },
    }).compatible
  ).toBe(false);
});

it.each([
  true,
  false,
])('respects continuation %s after a budget-only discovery with no cards', async (continuesDecision) => {
  const { discoveryChoices } = await import('./discovery-choices');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const prior = discoveryChoices({
    events: [],
    text: 'No matches',
    searchBudget: { currency: 'NGN', amount: 300000, exclusive: true },
  });
  const brief = shoppingBrief('Help me choose something for photos', 'NGN', {
    action: 'recommend',
    priority: null,
    subject: null,
  });
  const next = bindRecoveryDecision(
    {
      intent: 'clarify',
      budget: null,
      priority: null,
      targets: [],
      continuesDecision,
    },
    brief,
    prior
  );
  expect(next.continuesDecision).toBe(continuesDecision);
  if (continuesDecision) expect(next.missingDecisionInput).not.toBe('budget');
  else expect(next.missingDecisionInput).toBe('budget');
});
