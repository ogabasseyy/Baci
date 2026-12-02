import { describe, expect, it } from 'vitest';
import {
  computeOriginCompatibleRoomIndex,
  formatEdgeRoomId,
  pgHashTextExtended,
} from './pg-hash';

describe('pg-hash', () => {
  it('computes deterministic signed 64-bit hashes across tail lengths', () => {
    const samples = [
      '',
      'a',
      'ab',
      'abc',
      'abcd',
      'abcdefghijk',
      'abcdefghijkl',
      '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222',
    ];
    for (const s of samples) {
      const h1 = pgHashTextExtended(s, 0n);
      const h2 = pgHashTextExtended(s, 0n);
      expect(h1).toBe(h2);
      expect(h1 >= -(1n << 63n) && h1 <= (1n << 63n) - 1n).toBe(true);
    }
    expect(pgHashTextExtended('abc', 0n)).not.toBe(
      pgHashTextExtended('abd', 0n)
    );
  });

  it('produces zero-based room index in [0, roomCount) and event-scoped room IDs', () => {
    const eventId = '11111111-1111-4111-8111-111111111111';
    const customerId = '33333333-3333-4333-8333-333333333333';
    const idx = computeOriginCompatibleRoomIndex(eventId, customerId, 8);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(8);
    expect(formatEdgeRoomId(eventId, idx)).toBe(`${eventId}:room-000${idx}`);
    expect(formatEdgeRoomId(eventId, 0)).toBe(`${eventId}:room-0000`);
  });
});
