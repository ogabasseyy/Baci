import { expect, it, vi } from 'vitest';
import { createChatAutoReplyBudget } from './create-chat-auto-reply-budget';
import { researchChatAutoReply } from './research-chat-auto-reply';

const research = vi.hoisted(() => vi.fn());
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: research,
}));
const object = {
  intent: 'details',
  researchTopic: 'ports and connectors',
  needsHuman: false,
} as const;
const input = {
  namedProduct: {
    id: 'one',
    name: 'Phone',
    brand: null,
    category: null,
    description: null,
    status: 'active',
    image_url: null,
    stock: 1,
    price: 1,
  },
  object,
  modelId: 'test',
  shoppingEnabled: true,
  hasSpecs: false,
};
it('returns one sourced answer for a verified named product', async () => {
  const spec = {
    productName: 'Phone',
    topic: object.researchTopic,
    source: 'https://manufacturer.invalid/spec',
    summary: 'USB-C',
  };
  research.mockResolvedValueOnce(spec);
  const result = await researchChatAutoReply({
    ...input,
    budget: createChatAutoReplyBudget(),
  });
  expect(result).toMatchObject({
    ok: true,
    specHighlights: [spec],
    reply: {
      needsHuman: false,
      reply: 'USB-C\nSource: https://manufacturer.invalid/spec',
    },
  });
});
it('allows the original decision to continue if research fails or the time budget expires', async () => {
  research.mockReset().mockRejectedValue(new Error('offline'));
  for (const deadline of [undefined, 0])
    expect(
      await researchChatAutoReply({
        ...input,
        budget: createChatAutoReplyBudget(deadline),
      })
    ).toBeUndefined();
  expect(research).toHaveBeenCalledTimes(1);
});
it('never researches a staff case, a missing product or an already answered question', async () => {
  research.mockReset();
  for (const change of [
    { namedProduct: undefined },
    { hasSpecs: true },
    { shoppingEnabled: false },
    { object: { ...object, needsHuman: true } },
  ]) {
    expect(
      await researchChatAutoReply({
        ...input,
        ...change,
        budget: createChatAutoReplyBudget(),
      })
    ).toBeUndefined();
  }
  expect(research).not.toHaveBeenCalled();
});
