import { expect, it } from 'vitest';
import { utf8ByteLength } from './crypto';
import { initialArchiveProgress } from './room-archive-types';
import { writeArchivePart } from './write-archive-part';

it('adopts the immutable part when a previous write lost its read-back', async () => {
  const data = new Map<string, string>();
  let failRead = true;
  const bucket = {
    async put(key: string, value: string) {
      if (data.has(key)) return null;
      data.set(key, value);
      return {};
    },
    async get(key: string) {
      if (failRead) {
        failRead = false;
        throw new Error('Lost read-back');
      }
      const value = data.get(key);
      return value === undefined
        ? null
        : { size: utf8ByteLength(value), text: async () => value };
    },
  };
  const seal = {
    eventId: 'event',
    roomId: 'event:room-0000',
    attemptCount: 1,
    roomChecksumSha256: 'abc',
  };
  const rows = [
    {
      attemptId: 'attempt',
      customerId: 'customer',
      userId: 'user',
      merchantId: 'merchant',
      leaderboardUsername: 'Player',
      status: 'submitted',
      score: 1,
      elapsedMs: 100,
      submittedAtMs: 100,
      blocked: false,
      deleted: false,
      totalQuestions: 1,
    },
  ];
  await expect(
    writeArchivePart(bucket, seal, initialArchiveProgress, rows)
  ).rejects.toThrow('Lost read-back');
  await expect(
    writeArchivePart(bucket, seal, initialArchiveProgress, rows)
  ).resolves.toMatchObject({ count: 1, parts: 1, cursor: 'attempt' });
  expect(data.size).toBe(1);
});
