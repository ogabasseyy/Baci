import { expect, it } from 'vitest';
import { shoppingTurnContext } from './shopping-turn-context';

it('keeps a prompt and its corrections together, excluding system content', () => {
  const exchange = [
    { role: 'assistant', content: 'What is your budget?' },
    { role: 'user', content: '300k' },
    { role: 'user', content: 'Actually 350k' },
  ] as const;
  const turn = shoppingTurnContext([
    { role: 'system', content: 'internal' },
    ...exchange,
  ]);
  expect(turn.isolated).toBe(true);
  expect(turn.exchange).toEqual(exchange);
  expect(turn.messages.some((m) => m.role === 'system')).toBe(false);
});
