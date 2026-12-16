import { createOpenAI } from '@ai-sdk/openai';
import { expect, it, vi } from 'vitest';
import { shoppingProvider, withShoppingProvider } from './shopping-provider';

const makeProvider = () => createOpenAI({ apiKey: 'test-provider' });

it('shares one lazy provider across concurrent steps, isolated from overlapping customer turns', async () => {
  const create = vi.fn(makeProvider);
  const run = () =>
    withShoppingProvider(async () => {
      const planner = shoppingProvider(create);
      const steps = await Promise.all(
        [0, 1].map(async () => {
          await Promise.resolve();
          return shoppingProvider(create);
        })
      );
      for (const step of steps) expect(step).toBe(planner);
      return planner;
    });
  const [a, b] = await Promise.all([run(), run()]);
  expect(a).not.toBe(b);
  expect(create).toHaveBeenCalledTimes(2);
});

it('restores the parent provider when a nested turn rejects', async () => {
  await withShoppingProvider(async () => {
    const parent = shoppingProvider(makeProvider);
    await expect(
      withShoppingProvider(async () => {
        await Promise.resolve();
        expect(shoppingProvider(makeProvider)).not.toBe(parent);
        throw new Error('cancelled');
      })
    ).rejects.toThrow('cancelled');
    expect(shoppingProvider(makeProvider)).toBe(parent);
  });
});

it('keeps calls outside a shopping turn independent', () => {
  expect(shoppingProvider(makeProvider)).not.toBe(
    shoppingProvider(makeProvider)
  );
});
