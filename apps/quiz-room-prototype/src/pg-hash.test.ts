import { describe, expect, it } from 'vitest';
import {
  computeOriginCompatibleRoomIndex,
  formatEdgeRoomId,
  pgHashTextExtended,
} from './pg-hash';

/**
 * Exact reference vectors captured directly from PostgreSQL `hashtextextended(s, 0)`
 * across every tail length (0..12 bytes), negative/positive signed 64-bit outputs,
 * and a composite `<eventId>:<customerId>` key.
 */
const PG_HASHTEXTEXTENDED_VECTORS: readonly [string, bigint][] = [
  ['', -6939563903564495251n],
  ['a', 3591986179850072241n],
  ['ab', 2833316173711343549n],
  ['abc', -6747756470228489321n],
  ['abcd', -1038429303365892052n],
  ['abcde', 3076356108696143428n],
  ['abcdef', 290958262752763840n],
  ['abcdefg', -6158032784613548338n],
  ['abcdefgh', -8882191227074733005n],
  ['abcdefghi', -3278210106038014113n],
  ['abcdefghij', -3183301415634409076n],
  ['abcdefghijk', 3112909444737856467n],
  ['abcdefghijkl', -7556637188122330412n],
  ['test string of type text', -6578719834206879717n],
  [
    '11111111-1111-4111-8111-111111111111:33333333-3333-4333-8333-333333333333',
    -8657708457305788052n,
  ],
];

describe('pg-hash', () => {
  it('matches PostgreSQL hashtextextended(text, 0) bit-for-bit across all tail lengths', () => {
    for (const [input, expected] of PG_HASHTEXTEXTENDED_VECTORS) {
      expect(pgHashTextExtended(input, 0n)).toBe(expected);
    }
  });

  it('produces origin-compatible zero-based room index and event-scoped room IDs', () => {
    const eventId = '11111111-1111-4111-8111-111111111111';
    const customerId = '33333333-3333-4333-8333-333333333333';
    // abs(-8657708457305788052n) % 8n === 4n
    const idx = computeOriginCompatibleRoomIndex(eventId, customerId, 8);
    expect(idx).toBe(4);
    expect(formatEdgeRoomId(eventId, idx)).toBe(`${eventId}:room-0004`);
    expect(formatEdgeRoomId(eventId, 0)).toBe(`${eventId}:room-0000`);
  });
});
