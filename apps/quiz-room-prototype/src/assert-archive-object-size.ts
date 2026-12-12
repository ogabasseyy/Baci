// Room pages target 1 MiB of row data. Allow headroom for the chain header
// and single-row pages, then apply the same limit to writes and R2 reads.
const MAX_ARCHIVE_OBJECT_BYTES = 2 * 1024 * 1024;

export function assertArchiveObjectSize(bytes: number) {
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    bytes > MAX_ARCHIVE_OBJECT_BYTES
  )
    throw new Error('Room archive object exceeds size limit');
}
