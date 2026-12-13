import { describe, expect, it } from 'vitest';
import {
  expectInvalid,
  makeValidPayload,
  VALID_HASH,
} from '../test/fixtures/init-rooms';
import { parseInitRoomsPayload } from './init-rooms-validation';

describe('parseInitRoomsPayload', () => {
  it('parses a valid payload, trims/dedupes roomIds, and preserves optional numeric fields', () => {
    const parsed = parseInitRoomsPayload(
      makeValidPayload({
        roomIds: [' evt-1:room-0000 ', 'evt-1:room-0000', 'evt-1:room-0001  '],
        config: {
          eventId: ' evt-1 ',
          status: 'draft',
          retentionPeriodMs: 600_000,
          scoreboardTickMs: 2_000,
          flushTickMs: 5_000,
          timerMode: 'total_time_only',
        },
      })
    );

    expect(parsed.roomIds).toEqual(['evt-1:room-0000', 'evt-1:room-0001']);
    expect(parsed.config.eventId).toBe('evt-1');
    expect(parsed.config.status).toBe('draft');
    expect(parsed.config.retentionPeriodMs).toBe(600_000);
    expect(parsed.config.scoreboardTickMs).toBe(2_000);
    expect(parsed.config.flushTickMs).toBe(5_000);
    expect(parsed.config.timerMode).toBe('total_time_only');
  });

  it('rejects non-object top-level payload and invalid roomIds bounds/scoping', () => {
    expectInvalid(null, /must be an object/i);
    expectInvalid([], /must be an object/i);
    expectInvalid(makeValidPayload({ roomIds: [] }), /1 to 256/i);
    expectInvalid(
      makeValidPayload({
        roomIds: Array.from({ length: 257 }, (_, i) => `evt-1:room-${i}`),
      }),
      /1 to 256/i
    );
    expectInvalid(
      makeValidPayload({ roomIds: ['   '] }),
      /roomIds\[0\] must be a non-empty string/i
    );
    expectInvalid(
      makeValidPayload({ roomIds: [`evt-1:${'r'.repeat(125)}`] }),
      /exceeds max length/i
    );
    expectInvalid(
      makeValidPayload({ roomIds: ['other-evt:room-0000'] }),
      /must be scoped to config\.eventId/i
    );
  });

  it('rejects invalid config scalars, timing, and optional numeric fields', () => {
    expectInvalid(
      { roomIds: ['evt-1:room-0000'], config: null },
      /config must be an object/i
    );
    expectInvalid(
      makeValidPayload({ config: { eventId: 'e'.repeat(129) } }),
      /config\.eventId exceeds max length/i
    );
    expectInvalid(
      makeValidPayload({ config: { mode: 'staging' } }),
      /config\.mode/i
    );
    expectInvalid(
      makeValidPayload({ config: { contractVersion: 1 } }),
      /contractVersion must be 2/i
    );
    expectInvalid(
      makeValidPayload({ config: { status: 'archived' } }),
      /config\.status/i
    );
    expectInvalid(
      makeValidPayload({ config: { questionCount: 0 } }),
      /questionCount must be a positive integer/i
    );
    expectInvalid(
      makeValidPayload({
        config: { startsAtMs: 1000, endsAtMs: 1000 },
      }),
      /endsAtMs must be greater than config\.startsAtMs/i
    );
    expectInvalid(
      makeValidPayload({ config: { retentionPeriodMs: -1 } }),
      /retentionPeriodMs must be a positive finite number/i
    );
  });

  it('rejects invalid slots, variants, options, and incomplete active question pools', () => {
    expectInvalid(
      makeValidPayload({ config: { slots: [] } }),
      /1 to 200 slots/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          slots: [
            {
              id: 'slot-1',
              slotIndex: 0,
              active: true,
              variants: [
                {
                  id: 'var-1',
                  slotId: 'wrong-slot',
                  prompt: 'Q',
                  options: [{ id: 'o1', label: 'A' }],
                  answerKeyHash: VALID_HASH,
                  active: true,
                },
              ],
            },
          ],
        },
      }),
      /slotId must match parent slot\.id/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          slots: [
            {
              id: 'slot-1',
              slotIndex: 0,
              active: true,
              variants: [
                {
                  id: 'var-1',
                  slotId: 'slot-1',
                  prompt: 'p'.repeat(2_001),
                  options: [{ id: 'o1', label: 'A' }],
                  answerKeyHash: VALID_HASH,
                  active: true,
                },
              ],
            },
          ],
        },
      }),
      /prompt exceeds max length/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          slots: [
            {
              id: 'slot-1',
              slotIndex: 0,
              active: true,
              variants: [
                {
                  id: 'var-1',
                  slotId: 'slot-1',
                  prompt: 'Q',
                  options: [],
                  answerKeyHash: VALID_HASH,
                  active: true,
                },
              ],
            },
          ],
        },
      }),
      /1 to 20 options/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          slots: [
            {
              id: 'slot-1',
              slotIndex: 0,
              active: true,
              variants: [
                {
                  id: 'var-1',
                  slotId: 'slot-1',
                  prompt: 'Q',
                  options: [{ id: 'o1', label: 'l'.repeat(501) }],
                  answerKeyHash: VALID_HASH,
                  active: true,
                },
              ],
            },
          ],
        },
      }),
      /label exceeds max length/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          questionCount: 2,
        },
      }),
      /at least config\.questionCount active slots/i
    );
    expectInvalid(
      makeValidPayload({
        config: {
          slots: [
            {
              id: 'slot-1',
              slotIndex: 0,
              active: true,
              variants: [
                {
                  id: 'var-1',
                  slotId: 'slot-1',
                  prompt: 'Q',
                  options: [{ id: 'o1', label: 'A' }],
                  answerKeyHash: 'not-a-64-hex-hash',
                  active: true,
                },
              ],
            },
          ],
        },
      }),
      /64-character lowercase hex digest/i
    );
  });
});
