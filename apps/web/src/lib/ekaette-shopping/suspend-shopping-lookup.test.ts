import { expect, it } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { suspendCatalogueAction } from './suspend-shopping-lookup';

it('keeps a handover out of a pending catalogue lookup', () => {
  const state = {
    version: 1,
    budget: null,
    targets: [],
    coaching: { priority: null, missingDecisionInput: 'budget' },
  } as const;
  const text = 'I need help';
  const brief = shoppingBrief(text, 'NGN', {
    action: 'handoff',
    priority: null,
    subject: null,
  });
  const pending = { ...state, targets: [] };
  suspendCatalogueAction(pending, brief, undefined, text, 'NGN');
  expect(pending).toEqual(state);
});
