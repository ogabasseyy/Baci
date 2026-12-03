import { describe, expect, it } from 'vitest';
import { sha256Hex } from './crypto';
import { finishRoomArchive, initialArchiveProgress } from './room-archive';

describe('room archive', () => {
  it('writes even an empty room, verifies storage and signs the same bytes on retry', async () => {
    const data = new Map<string, string>();
    const bucket = {
      async put(key: string, value: string) {
        if (!data.has(key)) data.set(key, value);
      },
      async get(key: string) {
        const value = data.get(key);
        return value === undefined ? null : { text: async () => value };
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
});
