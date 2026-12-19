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

it.each([
  '12 Admiralty Way, Lagos',
  '12B Admiralty Way\nLagos',
  '12 Admiralty Way, Lagos. How much is that one?',
])('refuses an unlabelled postal address before shopping or name extraction: %s', async (question) => {
  for (const history of [
    [],
    [
      {
        role: 'assistant' as const,
        content: 'Who is receiving it?',
        checkoutNameRequested: true as const,
      },
    ],
  ]) {
    const result = await prepareChatwootQuestion(
      { history, question },
      true,
      undefined,
      2000
    );
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
  }
  expect(prepare).not.toHaveBeenCalled();
});
it('starts the next shopping context after a private disclosure', async () => {
  const recent = { role: 'assistant' as const, content: 'How can I help?' };
  const result = await prepareChatwootQuestion(
    {
      history: [{ role: 'user', content: '12 Admiralty Way, Lagos' }, recent],
      question: 'Do you have a backpack?',
    },
    true,
    undefined,
    2000
  );
  expect(result).toEqual({
    history: [recent],
    shoppingQuestion: 'Do you have a backpack?',
  });
});
