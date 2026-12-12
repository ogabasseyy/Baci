import { expect, it, vi } from 'vitest';
import { orchestrateEkaetteTurn } from './orchestrate-ekaette-turn';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: generate,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: () => [{ name: 'openai:gpt-6-sol' }],
  buildOgabasseyOpenAIProviderOptions: () => ({ reasoningEffort: 'none' }),
}));
const turn = {
  kind: 'checkout' as const,
  step: 'salary_day' as const,
  answer: 'end of month',
  question: 'Which day?',
  signal: new AbortController().signal,
};
it('rejects invented data from the checkout interpreter', async () => {
  generate.mockResolvedValueOnce({
    object: { intent: 'confirm', extractedValue: '28' },
  });
  expect(await orchestrateEkaetteTurn(turn)).toMatchObject({
    intent: 'unclear',
  });
  expect(generate).toHaveBeenCalledWith(
    expect.objectContaining({
      providerOptions: { openai: { reasoningEffort: 'none' } },
    })
  );
});
it('rejects late confirmations from abandoned sessions', async () => {
  const controller = new AbortController();
  generate.mockImplementationOnce(async () => {
    controller.abort();
    return { object: { intent: 'confirm' } };
  });
  await expect(
    orchestrateEkaetteTurn({
      ...turn,
      step: 'confirm_payment',
      answer: 'yes',
      signal: controller.signal,
    })
  ).rejects.toThrow();
});
