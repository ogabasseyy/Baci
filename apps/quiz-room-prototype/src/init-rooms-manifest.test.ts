import { describe, expect, it } from 'vitest';
import {
  expectInvalid,
  makeValidPayload,
  VALID_HASH,
} from '../test/fixtures/init-rooms';
import { EventCoordinatorEngine } from './coordinator';
import { finishRoomArchive } from './finish-room-archive';
import { parseManifestSettlementConfig } from './init-rooms-manifest';
import { parseInitRoomsPayload } from './init-rooms-validation';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { initialArchiveProgress } from './room-archive-types';

describe('archive init room manifests', () => {
  it('rejects impossible archive keys in v2 manifest configuration', () => {
    const manifest = {
      admissionSettlementVersion: 'v2_edge_manifest',
      expectedRoomIds: ['event:room?0000'],
      maxEntrants: null,
      deviceCap: 1,
    };
    expect(() => parseManifestSettlementConfig(manifest)).toThrow(
      /archive key/
    );

    const eventId = 'event:invalid';
    const roomIds = [`${eventId}:room-0000`];
    expectInvalid(
      makeValidPayload({
        roomIds,
        config: { ...manifest, eventId, expectedRoomIds: roomIds },
      }),
      /event id.*archive key/i
    );
  });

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

  it('leaves legacy manifest-only fields out of the config fingerprint', () => {
    expect(
      parseManifestSettlementConfig({ expectedRoomIds: ['ignored'] })
    ).toEqual({});
    expect(
      parseManifestSettlementConfig({
        admissionSettlementVersion: 'v1_pg_admissions',
        expectedRoomIds: ['ignored'],
        maxEntrants: 3,
        deviceCap: 4,
      })
    ).toEqual({ admissionSettlementVersion: 'v1_pg_admissions' });
  });
});
