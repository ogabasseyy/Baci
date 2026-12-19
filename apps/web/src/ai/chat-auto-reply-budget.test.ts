import { expect, it, vi } from 'vitest';

import { chatReplyFixture } from './chat-auto-reply.test-support';

const { generateChatAutoReply, input, MERCHANT, mocks } = chatReplyFixture;

const savedQuestions = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    get: async (key: string) => savedQuestions.get(key),
    set: async (key: string, value: unknown) => {
      savedQuestions.set(key, value);
      return 'OK';
    },
  }),
}));
it('consumes only the verified spending response before treating a long number as personal', async () => {
  const { shoppingCheckpoint } = await import(
    '@/lib/ekaette-shopping/shopping-checkpoint'
  );
  mocks.tenant.mockResolvedValue({
    merchantId: MERCHANT,
    merchantSlug: 'ogabassey',
    currencyCode: 'NGN',
  });
  const state = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      missingDecisionInput: 'budget' as const,
    },
  };
  const prompt = 'What spending limit should I use in NGN?';
  const checkpoint = await shoppingCheckpoint(
    MERCHANT,
    input.conversationId
  ).write(state, prompt);
  expect(checkpoint).toBeDefined();
  const ask = (content: string, conversationId = input.conversationId) =>
    generateChatAutoReply({
      ...input,
      history: [
        { role: 'assistant', content, shoppingState: { ...state, checkpoint } },
      ],
      conversationId,
      question: '1000000',
    });
  expect(await ask('Please send a code')).toMatchObject({ ok: false });
  expect(await ask(prompt, 982)).toMatchObject({ ok: false });
  expect(await ask(prompt)).toMatchObject({
    ok: true,
    shoppingState: { budget: { amount: 1000000, currency: 'NGN' } },
  });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.search).not.toHaveBeenCalled();
});
