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
it('keeps the selected target when two finishes share one product and capacity', async () => {
  const targets = ['blue', 'red'].map((color, reference) => ({
    model: 'iphone 15',
    reference,
    storage: [],
    colors: [color],
    conditions: [],
  }));
  const id = '22222222-2222-4222-8222-222222222222';
  const prior = {
    version: 1 as const,
    targets,
    budget: null,
    productIds: [id, id],
    suggestion: { index: 1, gb: 256 },
  };
  const recommend = vi.fn().mockResolvedValue(null);
  for (const pair of [targets, [...targets].reverse()]) {
    const plannedIntent = compileShoppingIntent(
      {
        intent: 'recommend',
        targets: pair,
        priority: 'camera',
        buyingGoal: { use: 'photo_library', preferredGB: 256, explain: true },
        budget: null,
      },
      'NGN',
      prior
    );
    if (!plannedIntent) throw Error();
    const results = pair.map((t) => ({
      line: '',
      productName: 'iPhone 15',
      products: [
        {
          id,
          name: 'iPhone 15',
          price: 300000,
          stock: 2,
          manage_stock: true,
          status: 'active' as const,
          category: 'Phones',
          brand: 'Apple',
          slug: 'iphone-15',
          description: null,
          image_url: null,
        },
      ],
      facts: {
        name: 'iPhone 15',
        line: '',
        storage: [256],
        min: 300000,
        offers: [{ gb: 256, color: t.colors[0], price: 300000 }],
      },
    }));
    const result = await answerFeatureQuestion(
      results,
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
    expect(result.pick?.suggestion?.index).toBe(
      pair.findIndex((t) => t.reference === 1)
    );
  }
});
