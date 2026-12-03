import { describe, expect, it } from 'vitest';
import { parseEventEdgeMeta, parseGuardPolicy } from './events-edge-meta';

describe('events-edge-meta', () => {
  it('parses valid eventEdgeMeta and skips malformed or out-of-range entries', () => {
    expect(parseEventEdgeMeta(null)).toBeUndefined();
    expect(parseEventEdgeMeta([])).toBeUndefined();
    expect(parseEventEdgeMeta('bad')).toBeUndefined();

    const parsed = parseEventEdgeMeta({
      'evt-ok': {
        expectedRoomCount: 16,
        maxEntrants: null,
        prizeApproved: true,
      },
      'evt-capped': {
        expectedRoomCount: 4,
        maxEntrants: 250,
        prizeApproved: false,
      },
      'evt-bad-max': {
        expectedRoomCount: 2,
        maxEntrants: 0,
        prizeApproved: 'yes',
      },
      'evt-zero-rooms': { expectedRoomCount: 0, maxEntrants: null },
      'evt-too-many': { expectedRoomCount: 257, maxEntrants: null },
      'evt-float': { expectedRoomCount: 2.5, maxEntrants: null },
      'evt-array': [],
    });

    expect(parsed).toEqual({
      'evt-ok': {
        expectedRoomCount: 16,
        maxEntrants: null,
        prizeApproved: true,
        edgeCheckInReady: false,
      },
      'evt-capped': {
        expectedRoomCount: 4,
        maxEntrants: 250,
        prizeApproved: false,
        edgeCheckInReady: false,
      },
      'evt-bad-max': {
        expectedRoomCount: 2,
        maxEntrants: null,
        prizeApproved: false,
        edgeCheckInReady: false,
      },
    });
  });

  it('parses valid guardPolicy and returns undefined on any invalid/missing field', () => {
    expect(
      parseGuardPolicy({
        phase: 'production',
        productionApproved: true,
        appAttestationMode: 'enforce',
      })
    ).toEqual({
      phase: 'production',
      productionApproved: true,
      appAttestationMode: 'enforce',
    });

    expect(parseGuardPolicy(undefined)).toBeUndefined();
    expect(parseGuardPolicy([])).toBeUndefined();
    expect(
      parseGuardPolicy({
        phase: 'beta',
        productionApproved: true,
        appAttestationMode: 'off',
      })
    ).toBeUndefined();
    expect(
      parseGuardPolicy({
        phase: '1a',
        productionApproved: 'true',
        appAttestationMode: 'off',
      })
    ).toBeUndefined();
    expect(
      parseGuardPolicy({
        phase: '1a',
        productionApproved: false,
        appAttestationMode: 'strict',
      })
    ).toBeUndefined();
  });
});
