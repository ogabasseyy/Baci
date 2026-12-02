const textEncoder = new TextEncoder();

function rot32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * Exact little-endian mirror of PostgreSQL `hash_bytes_extended`
 * (`src/common/hashfn.c`) / `pg_catalog.hashtextextended(text, 0)`.
 * Returns the signed 64-bit `bigint` produced by PostgreSQL.
 */
export function pgHashTextExtended(input: string, seed = 0n): bigint {
  const bytes = textEncoder.encode(input);
  let len = bytes.length;
  let a = (0x9e3779b9 + len + 3923095) >>> 0;
  let b = a;
  let c = a;

  const mix = () => {
    a = (a - c) >>> 0;
    a = (a ^ rot32(c, 4)) >>> 0;
    c = (c + b) >>> 0;
    b = (b - a) >>> 0;
    b = (b ^ rot32(a, 6)) >>> 0;
    a = (a + c) >>> 0;
    c = (c - b) >>> 0;
    c = (c ^ rot32(b, 8)) >>> 0;
    b = (b + a) >>> 0;
    a = (a - c) >>> 0;
    a = (a ^ rot32(c, 16)) >>> 0;
    c = (c + b) >>> 0;
    b = (b - a) >>> 0;
    b = (b ^ rot32(a, 19)) >>> 0;
    a = (a + c) >>> 0;
    c = (c - b) >>> 0;
    c = (c ^ rot32(b, 4)) >>> 0;
    b = (b + a) >>> 0;
  };

  const finalMix = () => {
    c = (c ^ b) >>> 0;
    c = (c - rot32(b, 14)) >>> 0;
    a = (a ^ c) >>> 0;
    a = (a - rot32(c, 11)) >>> 0;
    b = (b ^ a) >>> 0;
    b = (b - rot32(a, 25)) >>> 0;
    c = (c ^ b) >>> 0;
    c = (c - rot32(b, 16)) >>> 0;
    a = (a ^ c) >>> 0;
    a = (a - rot32(c, 4)) >>> 0;
    b = (b ^ a) >>> 0;
    b = (b - rot32(a, 14)) >>> 0;
    c = (c ^ b) >>> 0;
    c = (c - rot32(b, 24)) >>> 0;
  };

  if (seed !== 0n) {
    const uSeed = BigInt.asUintN(64, seed);
    a = (a + Number((uSeed >> 32n) & 0xffff_ffffn)) >>> 0;
    b = (b + Number(uSeed & 0xffff_ffffn)) >>> 0;
    mix();
  }

  let offset = 0;
  while (len >= 12) {
    a =
      (a +
        ((bytes[offset] ?? 0) |
          ((bytes[offset + 1] ?? 0) << 8) |
          ((bytes[offset + 2] ?? 0) << 16) |
          ((bytes[offset + 3] ?? 0) << 24))) >>>
      0;
    b =
      (b +
        ((bytes[offset + 4] ?? 0) |
          ((bytes[offset + 5] ?? 0) << 8) |
          ((bytes[offset + 6] ?? 0) << 16) |
          ((bytes[offset + 7] ?? 0) << 24))) >>>
      0;
    c =
      (c +
        ((bytes[offset + 8] ?? 0) |
          ((bytes[offset + 9] ?? 0) << 8) |
          ((bytes[offset + 10] ?? 0) << 16) |
          ((bytes[offset + 11] ?? 0) << 24))) >>>
      0;
    mix();
    offset += 12;
    len -= 12;
  }

  // Tail switch mirrors PG hash_bytes_extended (lowest byte of c reserved for length).
  if (len >= 11) c = (c + ((bytes[offset + 10] ?? 0) << 24)) >>> 0;
  if (len >= 10) c = (c + ((bytes[offset + 9] ?? 0) << 16)) >>> 0;
  if (len >= 9) c = (c + ((bytes[offset + 8] ?? 0) << 8)) >>> 0;
  if (len >= 8) b = (b + ((bytes[offset + 7] ?? 0) << 24)) >>> 0;
  if (len >= 7) b = (b + ((bytes[offset + 6] ?? 0) << 16)) >>> 0;
  if (len >= 6) b = (b + ((bytes[offset + 5] ?? 0) << 8)) >>> 0;
  if (len >= 5) b = (b + (bytes[offset + 4] ?? 0)) >>> 0;
  if (len >= 4) a = (a + ((bytes[offset + 3] ?? 0) << 24)) >>> 0;
  if (len >= 3) a = (a + ((bytes[offset + 2] ?? 0) << 16)) >>> 0;
  if (len >= 2) a = (a + ((bytes[offset + 1] ?? 0) << 8)) >>> 0;
  if (len >= 1) a = (a + (bytes[offset] ?? 0)) >>> 0;

  finalMix();
  const unsigned64 = (BigInt(b >>> 0) << 32n) | BigInt(c >>> 0);
  return BigInt.asIntN(64, unsigned64);
}

/**
 * Matches `check_in_quiz_event_v2`:
 * `pg_catalog.abs(pg_catalog.hashtextextended(event_id || ':' || customer_id, 0)) % room_count`.
 */
export function computeOriginCompatibleRoomIndex(
  eventId: string,
  customerId: string,
  roomCount: number
): number {
  const safeCount = Math.max(1, Math.trunc(roomCount));
  const hashed = pgHashTextExtended(`${eventId}:${customerId}`, 0n);
  const absHashed = hashed < 0n ? -hashed : hashed;
  return Number(absHashed % BigInt(safeCount));
}

/**
 * Matches `prepare_quiz_edge_rooms_v2` / `check_in_quiz_event_v2`:
 * `<eventId>:room-<zero-based 4-digit index>`.
 */
export function formatEdgeRoomId(eventId: string, roomIndex: number): string {
  return `${eventId}:room-${String(roomIndex).padStart(4, '0')}`;
}
