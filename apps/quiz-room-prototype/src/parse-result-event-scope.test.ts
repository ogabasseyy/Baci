import { expect, it } from 'vitest';
import { parseResultEventScope } from './parse-result-event-scope';

const resultUrl = 'https://edge.example/api/quiz/attempts/a1/result';

it('reads the optional result event UUID', () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  expect(parseResultEventScope(new URL(resultUrl))).toBeUndefined();
  expect(
    parseResultEventScope(new URL(`${resultUrl}?eventId=${eventId}`))
  ).toBe(eventId);
});

it('rejects malformed and empty result event scope', () => {
  for (const eventId of ['invalid', '']) {
    expect(() =>
      parseResultEventScope(new URL(`${resultUrl}?eventId=${eventId}`))
    ).toThrow('Invalid eventId');
  }
});
