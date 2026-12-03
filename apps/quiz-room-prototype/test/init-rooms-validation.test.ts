import { describe, expect, it } from 'vitest';
import { QuizRoomError } from '../src/contracts';
import { EventCoordinatorEngine } from '../src/coordinator';
import { parseInitRoomsPayload } from '../src/init-rooms-validation';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { finishRoomArchive, initialArchiveProgress } from '../src/room-archive';

const VALID_HASH = 'a'.repeat(64);

function makeValidPayload(overrides?: {
  roomIds?: unknown;
  config?: Record<string, unknown>;
}) {
  const nowMs = 1_700_000_000_000;
  return {
    roomIds: overrides?.roomIds ?? ['evt-1:room-0000', 'evt-1:room-0001'],
    config: {
      eventId: 'evt-1',
      merchantId: 'merch-1',
      mode: 'live',
      contractVersion: 2,
      rulesVersion: 'live-v1',
      questionCount: 1,
      timePerQuestionSeconds: 15,
      maxAttempts: 1,
      startsAtMs: nowMs,
      endsAtMs: nowMs + 60_000,
      status: 'active',
      slots: [
        {
          id: 'slot-1',
          slotIndex: 0,
          active: true,
          variants: [
            {
              id: 'var-1',
              slotId: 'slot-1',
              prompt: 'What is 2 + 2?',
              options: [
                { id: 'opt-a', label: '4' },
                { id: 'opt-b', label: '5' },
              ],
              answerKeyHash: VALID_HASH,
              active: true,
            },
          ],
        },
      ],
      ...overrides?.config,
    },
  };
}

function expectInvalid(payload: unknown, messagePattern: RegExp) {
  try {
    parseInitRoomsPayload(payload);
    throw new Error('Expected parseInitRoomsPayload to throw');
  } catch (error) {
    if (!(error instanceof QuizRoomError)) throw error;
    expect(error.status).toBe(400);
    expect(error.code).toBe('QUIZ_INVALID_INPUT');
    expect(error.message).toMatch(messagePattern);
  }
}

describe('parseInitRoomsPayload', () => {
  it('preserves the v2 settlement pin and rejects room set drift', () => {
    const pin = {
      admissionSettlementVersion: 'v2_edge_manifest',
      expectedRoomIds: ['evt-1:room-0000', 'evt-1:room-0001'],
      deviceCap: 1,
      maxEntrants: 77,
    };
    expect(
      parseInitRoomsPayload(makeValidPayload({ config: pin })).config
    ).toMatchObject(pin);
    expectInvalid(
      makeValidPayload({
        config: { ...pin, expectedRoomIds: ['evt-1:room-0000'] },
      }),
      /manifest/i
    );
    expectInvalid(
      makeValidPayload({
        config: { ...pin, admissionSettlementVersion: 'typo' },
      }),
      /settlement/i
    );
  });

  it('freezes the full SQL provisioning order and uses the receipt RPC key', async () => {
    const eventId = 'a8400000-0000-4000-8000-000000000001';
    // prepare_quiz_edge_rooms_v2 emits ordered generate_series indexes padded to four digits.
    const roomIds = Array.from(
      { length: 256 },
      (_, index) => `${eventId}:room-${String(index).padStart(4, '0')}`
    );
    const parsed = parseInitRoomsPayload(
      makeValidPayload({
        roomIds,
        config: {
          eventId,
          admissionSettlementVersion: 'v2_edge_manifest',
          expectedRoomIds: roomIds,
          deviceCap: 1,
          maxEntrants: null,
        },
      })
    );
    const storage = new NodeSqliteAdapter();
    try {
      const coordinator = new EventCoordinatorEngine({
        storage,
        roomClient: {
          sealRoom: async () => {
            throw new Error('Unexpected seal');
          },
        },
      });
      coordinator.freezeExpectedRooms({
        eventId,
        endsAtMs: parsed.config.endsAtMs,
        expectedRoomIds: parsed.roomIds,
      });
      const frozen = (await coordinator.getSnapshot(eventId)).expectedRoomIds;
      expect(frozen).toEqual(roomIds);

      const roomId = frozen.at(-1);
      if (!roomId) throw new Error('Missing final room');
      const receipt = await finishRoomArchive(
        {
          put: async () => undefined,
          get: async () => ({ size: 0, text: async () => '' }),
        },
        'fixture-secret',
        { eventId, roomId, attemptCount: 0, roomChecksumSha256: VALID_HASH },
        initialArchiveProgress
      );
      expect(receipt.archiveKey).toBe(
        `quiz-archive/v2/${eventId}/${eventId}%3Aroom-0255.ndjson`
      );
    } finally {
      storage.close();
    }
  });

  it('rejects matching v2 manifests that disagree with coordinator room order', () => {
    const roomIds = ['evt-1:room-0001', 'evt-1:room-0000'];
    expectInvalid(
      makeValidPayload({
        roomIds,
        config: {
          admissionSettlementVersion: 'v2_edge_manifest',
          expectedRoomIds: roomIds,
          deviceCap: 1,
          maxEntrants: null,
        },
      }),
      /order/i
    );
  });

  it('rejects v2 room IDs that would use a different R2 key than the receipt RPC', () => {
    const roomIds = ['evt-1:room?0000'];
    expect(() =>
      parseInitRoomsPayload(
        makeValidPayload({
          roomIds,
          config: {
            admissionSettlementVersion: 'v2_edge_manifest',
            expectedRoomIds: roomIds,
            deviceCap: 1,
            maxEntrants: null,
          },
        })
      )
    ).toThrow(/archive/i);
  });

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
        },
      })
    );

    expect(parsed.roomIds).toEqual(['evt-1:room-0000', 'evt-1:room-0001']);
    expect(parsed.config.eventId).toBe('evt-1');
    expect(parsed.config.status).toBe('draft');
    expect(parsed.config.retentionPeriodMs).toBe(600_000);
    expect(parsed.config.scoreboardTickMs).toBe(2_000);
    expect(parsed.config.flushTickMs).toBe(5_000);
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
