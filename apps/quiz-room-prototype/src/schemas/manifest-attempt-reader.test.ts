import { expect, it } from 'vitest';
import { manifestAttemptReaderSchema } from './manifest-attempt-reader';

it('accepts only the fields and UUIDs for the selected read', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  expect(
    manifestAttemptReaderSchema.parse({
      kind: 'result',
      attemptId: id,
      userId: id,
      merchantId: 'ignored',
    })
  ).toEqual({ kind: 'result', attemptId: id, userId: id });
  expect(
    manifestAttemptReaderSchema.safeParse({
      kind: 'active',
      userId: id,
      eventId: id,
      merchantId: id,
    }).success
  ).toBe(false);
  expect(
    manifestAttemptReaderSchema.safeParse({
      kind: 'result',
      userId: 'forged',
      attemptId: id,
    }).success
  ).toBe(false);
});
