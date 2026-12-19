import { expect, it } from 'vitest';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { shoppingBrief } from './shopping-evidence';
import { shoppingPlannerPrompt } from './shopping-planner-prompt';

const currency = 'NGN';
const prior: ShoppingState = {
  version: 1,
  targets: [
    {
      model: 'iphone 13',
      colors: ['red'],
      storage: [256],
      conditions: ['used'],
    },
  ],
  budget: { amount: 430000, exclusive: true, currency },
};
const messages: OgabasseyChatTurn[] = [
  { role: 'user', content: 'Previous private note' },
  {
    role: 'user',
    content: 'Is the iPhone 13 available? Reach me at test@example.invalid',
  },
];
const brief = shoppingBrief(messages[1].content, currency, undefined, prior);
it('limits public recovery to the validated brief and anonymous slots', () => {
  const { makePrompt } = shoppingPlannerPrompt(
    { messages, prior, currency },
    messages,
    undefined,
    brief,
    [430000]
  );
  const prompt = makePrompt(true);
  expect(JSON.parse(prompt)).toMatchObject({
    turns: [],
    previous: { targets: [{ model: 'Candidate 1' }], hasBudget: true },
  });
  expect(prompt).not.toMatch(
    /previous private note|example\.invalid|iphone 13|430000|256/i
  );
});
it('drops a saved decision if earlier messages left the safe history', () => {
  const { makePrompt, previous } = shoppingPlannerPrompt(
    { messages, prior, currency },
    messages.slice(1),
    undefined,
    brief,
    []
  );
  expect(previous).toBeNull();
  expect(JSON.parse(makePrompt(true)).previous).toBeNull();
});
