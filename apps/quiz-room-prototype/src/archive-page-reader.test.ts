import { describe, expect, it, vi } from 'vitest';
import { readArchivePage } from './archive-page-reader';
import { archivePartKey } from './archive-part-key';
import { type ArchiveAttempt, ArchiveRanking } from './archive-ranking';
import { archiveSignaturePayload } from './archive-signature-payload';
import type { QuizRoomSealManifest } from './contracts';
import { hmacSha256Base64Url, sha256Hex } from './crypto';
import { finishRoomArchive } from './finish-room-archive';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { initialArchiveProgress } from './room-archive-types';
import { writeArchivePart } from './write-archive-part';

async function archiveFixture(overrides: Record<string, unknown> = {}) {
  const data = new Map<string, string>();
  const read = vi.fn(async (key: string) => {
    const value = data.get(key);
    if (value === undefined) throw new Error('Missing fixture archive');
    return value;
  });
  const bucket = {
    async put(key: string, value: string) {
      data.set(key, value);
    },
    async get(key: string) {
      const value = data.get(key);
      return value === undefined
        ? null
        : { size: Buffer.byteLength(value), text: async () => value };
    },
  };
  const seal: QuizRoomSealManifest = {
    eventId: 'event',
    roomId: 'room',
    persistedCloseAtMs: 10,
    eventStatus: 'completed',
    sealMode: 'persisted_close',
    attemptCount: 2,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'a'.repeat(64),
  };
  const first: ArchiveAttempt = {
    attemptId: 'first',
    customerId: 'customer-1',
    userId: 'user-1',
    merchantId: 'merchant',
    leaderboardUsername: 'Player',
    status: 'submitted',
    score: 1,
    elapsedMs: 2,
    submittedAtMs: 3,
    blocked: false,
    deleted: false,
    totalQuestions: 1,
  };
  const second = { ...first, attemptId: 'second', customerId: 'customer-2' };
  const progress = await writeArchivePart(
    bucket,
    seal,
    initialArchiveProgress,
    [first]
  );
  const withBundle = {
    ...second,
    bundle: { transcript: 'private' },
    ...overrides,
  };
  const published = await writeArchivePart(bucket, seal, progress, [
    withBundle,
  ]);
  const secret = 'archive-test-secret';
  const archive = await finishRoomArchive(bucket, secret, seal, published);
  return {
    archive,
    seal: { ...seal, archive },
    read,
    secret,
    data,
    first,
    second,
  };
}

describe('readArchivePage', () => {
  it.each([
    [[], 0],
    [[{ timeout: true }], 0],
    [[{ timeout: false }], 1],
  ] as const)('ranks only actual timely answers from %j without losing the archive cursor', async (answers, count) => {
    const { seal, read, secret } = await archiveFixture({
      score: 0,
      bundle: { answers },
    });
    const page = await readArchivePage(seal, 'event', 'room', undefined, {
      read,
      secret,
    });
    expect(page.next?.remaining).toBe(1);
    expect(page.rows[0]).not.toHaveProperty('bundle');
    const db = new NodeSqliteAdapter(':memory:');
    try {
      const ranking = new ArchiveRanking(db);
      ranking.add(page.rows);
      expect(ranking.count()).toBe(count);
    } finally {
      db.close();
    }
  });
  it('follows the authenticated cursor and omits transcripts from returned rows', async () => {
    const { seal, read, secret, first, second } = await archiveFixture();
    const page = await readArchivePage(seal, 'event', 'room', undefined, {
      read,
      secret,
    });
    expect(page.rows).toEqual([second]);
    expect(page.next).toMatchObject({ number: 1, remaining: 1 });
    expect(
      await readArchivePage(seal, 'event', 'room', page.next, { read, secret })
    ).toEqual({ rows: [first], next: undefined });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('rejects a seal for a different room before reading storage', async () => {
    const { seal, read, secret } = await archiveFixture();
    await expect(
      readArchivePage(seal, 'event', 'other-room', undefined, { read, secret })
    ).rejects.toThrow('Invalid signed room seal');
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { customerId: 123 },
    { attemptId: '' },
    { score: undefined },
    { score: 1.5 },
    { score: 2 },
    { elapsedMs: -1 },
    { elapsedMs: '2' },
    { submittedAtMs: 9_000_000_000_000_000 },
    { totalQuestions: 0 },
    { status: 'unknown' },
    { blocked: 'false' },
  ])('rejects a signed part with invalid attempt fields %j', async (overrides) => {
    const { seal, read, secret } = await archiveFixture(overrides);
    await expect(
      readArchivePage(seal, 'event', 'room', undefined, { read, secret })
    ).rejects.toThrow('Invalid archive part');
  });

  it('preserves an unsubmitted attempt for eligibility filtering', async () => {
    const { seal, read, secret } = await archiveFixture({
      status: 'expired',
      score: 0,
      submittedAtMs: null,
      leaderboardUsername: '',
    });
    const page = await readArchivePage(seal, 'event', 'room', undefined, {
      read,
      secret,
    });
    expect(page.rows).toMatchObject([
      {
        status: 'expired',
        score: 0,
        submittedAtMs: null,
        leaderboardUsername: '',
      },
    ]);
  });

  it.each([
    '{"parts":',
    'null',
    JSON.stringify({ parts: 1, count: 2, lastHash: ['a'.repeat(64)] }),
    JSON.stringify({ parts: 3, count: 2, lastHash: 'a'.repeat(64) }),
  ])('classifies malformed signed roots and does not fetch parts (%s)', async (root) => {
    const { seal, archive, data, read, secret } = await archiveFixture();
    const checksum = await sha256Hex(root);
    data.set(archive.archiveKey, root);
    seal.archive = {
      ...archive,
      archiveSha256: checksum,
      signature: await hmacSha256Base64Url(
        archiveSignaturePayload(seal, archive.archiveKey, checksum),
        secret
      ),
    };

    await expect(
      readArchivePage(seal, 'event', 'room', undefined, { read, secret })
    ).rejects.toThrow('Invalid archive root');
    expect(read).toHaveBeenCalledExactlyOnceWith(archive.archiveKey);
  });

  it.each([
    '{"previous":',
    'null',
    '{}',
    '{"previous":"bad-digest"}',
  ])('classifies an authenticated malformed part header (%s)', async (header) => {
    const { seal, archive, data, read, secret, second } =
      await archiveFixture();
    const part = [header, JSON.stringify(second), ''].join('\n');
    data.set(archivePartKey(archive.archiveKey, 2), part);
    const root = JSON.stringify({
      parts: 2,
      count: 2,
      lastHash: await sha256Hex(part),
    });
    const checksum = await sha256Hex(root);
    data.set(archive.archiveKey, root);
    seal.archive = {
      ...archive,
      archiveSha256: checksum,
      signature: await hmacSha256Base64Url(
        archiveSignaturePayload(seal, archive.archiveKey, checksum),
        secret
      ),
    };

    await expect(
      readArchivePage(seal, 'event', 'room', undefined, { read, secret })
    ).rejects.toThrow('Invalid archive part');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('rejects a modified part before decoding it', async () => {
    const { seal, archive, data, read, secret } = await archiveFixture();
    data.set(archivePartKey(archive.archiveKey, 2), 'corrupted-part');
    await expect(
      readArchivePage(seal, 'event', 'room', undefined, { read, secret })
    ).rejects.toThrow('Room archive part checksum mismatch');
  });
});
