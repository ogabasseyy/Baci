import { assertArchiveObjectSize } from './assert-archive-object-size';
import type { ArchiveBucket } from './room-archive-types';

export async function readArchiveObject(
  bucket: Pick<ArchiveBucket, 'get'>,
  key: string
) {
  const stored = await bucket.get(key);
  if (!stored) throw new Error('Missing sealed archive');
  assertArchiveObjectSize(stored.size);
  return stored.text();
}
