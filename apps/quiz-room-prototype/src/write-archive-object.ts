import { assertArchiveObjectSize } from './assert-archive-object-size';
import { sha256Hex, utf8ByteLength } from './crypto';
import { readArchiveObject } from './read-archive-object';
import type { ArchiveBucket } from './room-archive-types';

export async function writeArchiveObject(
  bucket: ArchiveBucket,
  key: string,
  body: string
) {
  assertArchiveObjectSize(utf8ByteLength(body));
  const checksum = await sha256Hex(body);
  await bucket.put(key, body, {
    onlyIf: { etagDoesNotMatch: '*' },
    sha256: checksum,
  });
  // A failed conditional put returns null when an earlier write already won.
  // Verify that same immutable object as part of the retry.
  if ((await sha256Hex(await readArchiveObject(bucket, key))) !== checksum)
    throw new Error('Room archive checksum mismatch');
  return checksum;
}
