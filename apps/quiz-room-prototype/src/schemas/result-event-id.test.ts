import { expect, it } from 'vitest';
import { resultEventIdSchema } from './result-event-id';

it('accepts a valid result event UUID', () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  expect(resultEventIdSchema.parse(eventId)).toBe(eventId);
});

it.each([
  '',
  'not-an-event',
  '11111111-1111-4111-1111-111111111111',
  '11111111-1111-4111-8111-111111111111/other',
  42,
])('rejects malformed result event scope %s', (input) => {
  expect(resultEventIdSchema.safeParse(input).success).toBe(false);
});
