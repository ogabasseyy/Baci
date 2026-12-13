import { expect, it, vi } from 'vitest';
import { prepareChatwootQuestion } from './prepare-chatwoot-question';

const prepare = vi.hoisted(() => vi.fn());
vi.mock('./orchestrate-ekaette-turn', () => ({
  orchestrateEkaetteTurn: prepare,
}));

it('keeps contact information out of a shopping question', async () => {
  expect(
    await prepareChatwootQuestion(
      { history: [], question: 'iPhone 11 price? guest@example.invalid' },
      true,
      undefined,
      2000
    )
  ).toEqual({ history: [], shoppingQuestion: 'iPhone 11 price?' });
});
it('never treats a checkout name as a product when the model is unavailable', async () => {
  expect(
    await prepareChatwootQuestion(
      {
        history: [
          {
            role: 'assistant',
            content: 'Who is receiving it?',
            checkoutNameRequested: true,
          },
        ],
        question: 'Ada',
      },
      true,
      undefined,
      2000
    )
  ).toEqual({ ok: false, reason: 'unavailable' });
  expect(prepare).not.toHaveBeenCalled();
});
