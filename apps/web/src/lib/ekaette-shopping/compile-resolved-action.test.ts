import { expect, it } from 'vitest';
import { compileResolvedAction } from './compile-resolved-action';

it('compiles scoped catalogue filters independently of the shopper phrasing', () => {
  const target = {
    model: 'iphone 13',
    storage: [128],
    colors: ['blue'],
    conditions: [],
  };
  const plan = {
    intent: 'lookup' as const,
    targets: [target],
    budget: null,
    priority: null,
  };
  const result = compileResolvedAction(
    { plan, query: [target], saved: [target] },
    undefined,
    'Any red flags?'
  );
  expect(result?.state.targets).toEqual([target]);
  expect(result?.targets).toEqual(['iphone 13']);
});
