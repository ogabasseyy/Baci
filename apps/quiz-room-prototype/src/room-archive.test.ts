import { describe, expect, it, vi } from 'vitest';
import { sha256Hex, utf8ByteLength } from './crypto';
import {
  finishRoomArchive,
  initialArchiveProgress,
  writeArchivePart,
} from './room-archive';

describe('room archive', () => {
  it('writes even an empty room, verifies storage and signs the same bytes on retry', async () => {
    const data = new Map<string, string>();
    const bucket = {
      async put(key: string, value: string) {
        if (!data.has(key)) data.set(key, value);
      },
      async get(key: string) {
        const value = data.get(key);
        return value === undefined
          ? null
          : { size: utf8ByteLength(value), text: async () => value };
      },
    };
    const seal = {
      eventId: 'event',
      roomId: 'room',
      attemptCount: 0,
      roomChecksumSha256: 'abc',
    };
    const first = await finishRoomArchive(
      bucket,
      'secret',
      seal,
      initialArchiveProgress
    );
    expect(first.archiveSha256).toBe(await sha256Hex(''));
    expect(first.signature.length).toBeGreaterThan(32);
    expect(
      await finishRoomArchive(bucket, 'secret', seal, initialArchiveProgress)
    ).toEqual(first);
    data.set(first.archiveKey, 'corrupt');
    await expect(
      finishRoomArchive(bucket, 'secret', seal, initialArchiveProgress)
    ).rejects.toThrow(/checksum/i);
  });

  it('rejects reserved key characters before writing an archive', async () => {
    const put = vi.fn();
    const bucket = { put, get: async () => null };
    for (const roomId of ['event:room%1', 'event:room/1', 'event:room?1']) {
      await expect(
        finishRoomArchive(
          bucket,
          'secret',
          {
            eventId: 'event',
            roomId,
            attemptCount: 0,
            roomChecksumSha256: 'abc',
          },
          initialArchiveProgress
        )
      ).rejects.toThrow('Invalid room archive key');
    }
    expect(put).not.toHaveBeenCalled();
  });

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
});
