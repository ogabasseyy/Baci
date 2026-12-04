import { expect, it, vi } from 'vitest';
import type { QuizRoomSealManifest } from '../src/contracts';
import { initialArchiveProgress } from '../src/room-archive-types';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it('returns HTTP 202 after eight archived parts and finishes the ninth from the durable cursor', async () => {
  const { QuizRoomDO } = await import('../src/index');
  const seal: QuizRoomSealManifest = {
    roomId: 'r',
    eventId: 'e',
    persistedCloseAtMs: 1,
    eventStatus: 'completed',
    sealMode: 'scheduled_ends_at',
    attemptCount: 9,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'a'.repeat(64),
    archiveEvent: { merchantId: 'm', mode: 'live' },
  };
  let progress = initialArchiveProgress;
  const parts = new Map<string, string>();
  const pages = vi.fn(async (cursor: string) => [
    { attemptId: String(Number(cursor) + 1) },
  ]);
  const doWithCheckpoint = () => {
    const room = Object.create(QuizRoomDO.prototype) as InstanceType<
      typeof QuizRoomDO
    >;
    Object.assign(room, {
      env: {
        QUIZ_ARCHIVE_SIGNING_SECRET: 's',
        QUIZ_ARCHIVE_R2: {
          async put(key: string, body: string) {
            if (!parts.has(key)) parts.set(key, body);
          },
          async get(key: string) {
            const value = parts.get(key) ?? '';
            return { size: Buffer.byteLength(value), text: async () => value };
          },
        },
      },
      engine: {
        seal: async () => seal,
        getArchiveProgress: () => progress,
        getSealedArchivePage: pages,
        recordArchiveProgress: (next: typeof progress) => {
          progress = next;
        },
        recordArchiveReceipt: (value: QuizRoomSealManifest['archive']) => {
          seal.archive = value;
        },
      },
    });
    return room;
  };
  const request = () =>
    new Request('https://room.internal/internal/seal', {
      method: 'POST',
      body: JSON.stringify({
        eventId: 'e',
        endsAtMs: 1,
        persistedCloseAtMs: 1,
        mode: 'scheduled_ends_at',
      }),
    });
  const pending = await doWithCheckpoint().fetch(request());
  expect(pending.status).toBe(202);
  expect(await pending.json()).toMatchObject({
    archiveInProgress: true,
    archivedAttemptCount: 8,
    attemptCount: 9,
  });
  const done = await doWithCheckpoint().fetch(request());
  expect(done.status).toBe(200);
  expect(await done.json()).toMatchObject({
    attemptCount: 9,
    archive: { archiveSha256: expect.any(String) },
  });
  expect(pages.mock.calls.map(([cursor]) => cursor)).toEqual([
    '',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
  ]);
});
