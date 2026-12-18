import { createOpenAI } from '@ai-sdk/openai';
import { expect, it, vi } from 'vitest';
import { shoppingProvider } from './shopping-provider';

const makeProvider = () => createOpenAI({ apiKey: 'test-provider' });

it('shares one lazy provider across concurrent steps, isolated from overlapping customer turns', async () => {
  const create = vi.fn(makeProvider);
  const run = () =>
    shoppingProvider.run(async () => {
      const planner = shoppingProvider.get(create);
      const steps = await Promise.all(
        [0, 1].map(async () => {
          await Promise.resolve();
          return shoppingProvider.get(create);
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
  await shoppingProvider.run(async () => {
    const parent = shoppingProvider.get(makeProvider);
    await expect(
      shoppingProvider.run(async () => {
        await Promise.resolve();
        expect(shoppingProvider.get(makeProvider)).not.toBe(parent);
        throw new Error('cancelled');
      })
    ).rejects.toThrow('cancelled');
    expect(shoppingProvider.get(makeProvider)).toBe(parent);
  });
});

it('keeps calls outside a shopping turn independent', () => {
  expect(shoppingProvider.get(makeProvider)).not.toBe(
    shoppingProvider.get(makeProvider)
  );
});
