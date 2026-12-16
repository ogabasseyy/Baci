import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';
import { phoneInspectionAdvice } from './phone-inspection-advice';

const { mock, plan, orchestrateShoppingTurn, request, target } =
  shoppingTurnFixture;
it('deduplicates the same inspection without losing the shopper-specific advice', () => {
  const text = phoneInspectionAdvice(
    ['battery', 'battery'],
    'A long commute makes this important.'
  );
  expect(text).toMatch(/^A long commute/);
  expect(text.match(/Check battery health/g)).toHaveLength(1);
});
it('explains why the suggested inspection matters for this shopper', async () => {
  const practicalAdvice =
    'For long shifts away from power, unexpected shutdowns matter more than small scratches.';
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
    priority: null,
    practicalAdvice,
  });
  const result = await orchestrateShoppingTurn(
    request('I work long shifts outside. What should I inspect?')
  );
  expect(result?.reply.text).toContain(practicalAdvice);
  expect(result?.reply.text).toContain('Check battery health');
  expect(result?.state?.targets).toEqual([target]);
});
