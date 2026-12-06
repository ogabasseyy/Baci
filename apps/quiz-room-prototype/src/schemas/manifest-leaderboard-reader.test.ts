import { expect, it } from 'vitest';
import { manifestLeaderboardReaderSchema } from './manifest-leaderboard-reader';

const reader = {
  eventId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  customerId: '33333333-3333-4333-8333-333333333333',
  merchantId: '44444444-4444-4444-8444-444444444444',
};

it('accepts UUIDs for the authorized leaderboard identity', () => {
  expect(manifestLeaderboardReaderSchema.parse(reader)).toEqual(reader);
});

it('requires the merchant identity', () => {
  expect(
    manifestLeaderboardReaderSchema.safeParse({ ...reader, merchantId: '' })
      .success
  ).toBe(false);
});
