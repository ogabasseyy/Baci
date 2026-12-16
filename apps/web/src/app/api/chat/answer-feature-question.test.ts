import { expect, it, vi } from 'vitest';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { answerFeatureQuestion } from './answer-feature-question';

it('does not rerank a different offer when the original cannot be checked', async () => {
  const target = {
    model: 'iphone 15',
    storage: [],
    colors: [],
    conditions: [],
  };
  const prior = {
    version: 1 as const,
    targets: [target],
    budget: null,
    productIds: ['22222222-2222-4222-8222-222222222222'],
    suggestion: { index: 0, gb: 256 },
  };
  const plannedIntent = compileShoppingIntent(
    {
      intent: 'recommend',
      targets: [target],
      priority: 'camera',
      buyingGoal: { use: 'photo_library', preferredGB: 256, explain: true },
      budget: null,
    },
    'NGN',
    prior
  );
  if (!plannedIntent) throw Error('expected plan');
  const recommend = vi.fn();
  const result = await answerFeatureQuestion(
    [{ line: '', products: [], productName: 'iPhone 15' }],
    {
      messages: [],
      currency: 'NGN',
      search: vi.fn(),
      inspect: vi.fn(),
      recommend,
      plannedIntent,
    },
    new Intl.NumberFormat()
  );
  expect(result.pick).toMatchObject({
    unavailableConfiguration: true,
    events: [],
  });
  expect(result.pick?.text).toContain('256 GB');
  expect(recommend).not.toHaveBeenCalled();
});
