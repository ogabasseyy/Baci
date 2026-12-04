import { expect, it } from 'vitest';
import { playerPassTokenClaimSchema } from './player-pass-token-claim';

it('requires the event, authenticated user, and retry identifiers', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const valid = {
    eventId: id,
    userId: id,
    deviceHash: 'a'.repeat(64),
    checkInRequestId: id,
  };
  expect(playerPassTokenClaimSchema.parse(valid)).toEqual(valid);
  expect(
    playerPassTokenClaimSchema.safeParse({ ...valid, userId: 'invalid' })
      .success
  ).toBe(false);
  expect(
    playerPassTokenClaimSchema.safeParse({ eventId: id, userId: id }).success
  ).toBe(false);
});
