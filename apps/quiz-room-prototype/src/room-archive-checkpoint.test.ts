import { expect, it, vi } from 'vitest';
import type { QuizRoomSealManifest } from './contracts';
import { archiveRoomSealCheckpoint } from './room-archive-checkpoint';
import { initialArchiveProgress } from './room-archive-types';

it('retries the same immutable part before committing its checkpoint and receipt', async () => {
  const manifest: QuizRoomSealManifest = {
    eventId: 'event',
    roomId: 'room',
    persistedCloseAtMs: 10,
    eventStatus: 'completed',
    sealMode: 'persisted_close',
    attemptCount: 1,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'a'.repeat(64),
    archiveEvent: { merchantId: 'merchant', mode: 'live' },
  };
  const store = {
    getArchiveProgress: () => initialArchiveProgress,
    getSealedArchivePage: vi.fn(async (_cursor: string) => [
      {
        attemptId: 'first',
        customerId: 'customer',
        userId: 'user',
        merchantId: 'merchant',
        leaderboardUsername: '',
        status: 'submitted',
        score: 1,
        elapsedMs: 2,
        submittedAtMs: 3,
        blocked: false,
        deleted: false,
        totalQuestions: 1,
      },
    ]),
    recordArchiveProgress: vi.fn(),
    recordArchiveReceipt: vi.fn(),
  };
  const objects = new Map<string, string>();
  let failRead = true;
  const bucket = {
    async put(key: string, value: string) {
      if (!objects.has(key)) objects.set(key, value);
    },
    async get(key: string) {
      if (failRead) {
        failRead = false;
        throw new Error('read-back interrupted');
      }
      const value = objects.get(key);
      return value === undefined
        ? null
        : { size: Buffer.byteLength(value), text: async () => value };
    },
  };

  await expect(
    archiveRoomSealCheckpoint(manifest, store, bucket, 'secret')
  ).rejects.toThrow('read-back interrupted');
  expect(store.recordArchiveProgress).not.toHaveBeenCalled();
  expect(store.recordArchiveReceipt).not.toHaveBeenCalled();
  expect(objects.size).toBe(1);

  const completed = await archiveRoomSealCheckpoint(
    manifest,
    store,
    bucket,
    'secret'
  );
  expect(completed).toMatchObject({
    status: 200,
    body: { archive: { signature: expect.any(String) } },
  });
  expect(store.getSealedArchivePage.mock.calls).toEqual([[''], ['']]);
  expect(store.recordArchiveProgress).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ count: 1, cursor: 'first' })
  );
  expect(store.recordArchiveReceipt).toHaveBeenCalledTimes(1);
  expect(objects.size).toBe(2);
});
