import { expect, it } from 'vitest';
import { advanceCoaching } from './advance-coaching';

it('drops the old purchase constraints after a category change', () => {
  const next = advanceCoaching(
    {
      intent: 'discover',
      priority: null,
      targets: [],
      budget: null,
      continuesDecision: true,
    },
    'priority',
    {
      version: 1,
      budget: null,
      targets: [],
      coaching: {
        priority: 'battery',
        category: 'phones',
        requirements: { colors: ['blue'] },
      },
    },
    { category: 'laptops', options: {} }
  );
  expect(next.state.coaching?.category).toBe('laptops');
  expect(next.state.coaching?.requirements?.colors).toBeUndefined();
  expect(next.state.coaching?.priority).not.toBe('battery');
});
