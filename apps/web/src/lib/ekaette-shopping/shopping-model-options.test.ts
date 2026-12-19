import { expect, it } from 'vitest';
import { shoppingModelOptions } from './shopping-model-options';

it('keeps public shopping requests low latency and requests zero data retention', () => {
  expect(shoppingModelOptions()).toMatchObject({
    openai: { reasoningEffort: 'none' },
    qwen: {
      reasoning: { effort: 'none' },
      providerOptions: { gateway: { zeroDataRetention: true } },
    },
    google: { thinkingConfig: { thinkingLevel: 'minimal' } },
  });
});
