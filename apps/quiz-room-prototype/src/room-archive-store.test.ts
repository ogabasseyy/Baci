import { afterAll, expect, it } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { RoomArchiveStore } from './room-archive-store';

const db = new NodeSqliteAdapter();
afterAll(() => db.close());

function fixture() {
  const metadata = new Map<string, unknown>();
  const store = new RoomArchiveStore(
    db,
    {
      read: <T>(key: string) => (metadata.get(key) as T | undefined) ?? null,
      write: (key, value) => {
        metadata.set(key, value);
      },
    },
    () => {
      throw new Error('unexpected config read');
    },
    () => {
      throw new Error('unexpected bundle read');
    }
  );
  return { store, metadata };
}

it('keeps the latest completed archive page when an older checkpoint is replayed', () => {
  const { store } = fixture();
  const first = { parts: 1, count: 1, cursor: 'a', lastHash: 'first' };
  const next = { parts: 2, count: 3, cursor: 'c', lastHash: 'next' };
  store.recordArchiveProgress(first);
  store.recordArchiveProgress(next);
  store.recordArchiveProgress(first);
  expect(store.getArchiveProgress()).toEqual(next);
});

it('attaches a receipt only to an archive-enabled seal', async () => {
  const { store, metadata } = fixture();
  const receipt = {
    archiveKey: 'room',
    archiveSha256: 'checksum',
    signature: 'signed',
  };
  await expect(store.getSealedArchivePage('')).resolves.toBeNull();
  expect(() => store.recordArchiveReceipt(receipt)).toThrow('Missing v2 seal');
  const seal = {
    eventId: 'event',
    archiveEvent: { merchantId: 'merchant', mode: 'test' },
  };
  metadata.set('seal_manifest', seal);
  store.recordArchiveReceipt(receipt);
  expect(metadata.get('seal_manifest')).toEqual({ ...seal, archive: receipt });
});
