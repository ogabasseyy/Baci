import { expect, it } from 'vitest';
import { budgetClarification, decisionGuidance } from './decision-guidance';

it('keeps a spending clarification in the merchant currency and asks for the missing preference', () => {
  expect(budgetClarification('KES')).toContain('KES');
  const text = decisionGuidance(
    { intent: 'clarify', budget: null, priority: 'battery', targets: [] },
    'budget'
  );
  expect(text).toMatch(/charge/i);
  expect(text).toMatch(/spend/i);
});
