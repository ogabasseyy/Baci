import type { QuizEventConfig } from './contracts';
import {
  invalid,
  requireBoundedArray,
  requireInt,
  requireNonEmptyString,
} from './init-rooms-input';
import { isArchiveEventId } from './is-archive-event-id';
import { isArchiveRoomId } from './is-archive-room-id';

export const MAX_INIT_ROOMS = 256;
export const MAX_ID_LENGTH = 128;

export function parseManifestSettlementConfig(
  raw: Record<string, unknown>
): Pick<
  QuizEventConfig,
  'admissionSettlementVersion' | 'expectedRoomIds' | 'deviceCap' | 'maxEntrants'
> {
  const version = raw.admissionSettlementVersion;
  if (
    version !== undefined &&
    version !== 'v1_pg_admissions' &&
    version !== 'v2_edge_manifest'
  )
    invalid('Unknown admission settlement version');
  const settlement: Pick<
    QuizEventConfig,
    | 'admissionSettlementVersion'
    | 'expectedRoomIds'
    | 'deviceCap'
    | 'maxEntrants'
  > = {};
  if (version !== undefined) settlement.admissionSettlementVersion = version;
  if (version === 'v2_edge_manifest') {
    settlement.expectedRoomIds = requireBoundedArray(
      raw.expectedRoomIds,
      'manifest expectedRoomIds',
      MAX_INIT_ROOMS,
      'rooms'
    ).map((id) => {
      const roomId = requireNonEmptyString(
        id,
        'manifest roomId',
        MAX_ID_LENGTH
      );
      if (!isArchiveRoomId(roomId))
        invalid('Expected room manifest contains an invalid archive key ID');
      return roomId;
    });
    settlement.maxEntrants =
      raw.maxEntrants === null
        ? null
        : requireInt(raw.maxEntrants, 'maxEntrants', 1);
    if (raw.deviceCap !== 1) invalid('deviceCap must be 1 for edge admission');
    settlement.deviceCap = 1;
  }
  return settlement;
}

export function parseProvisionedRoomIds(
  rawRoomIds: readonly unknown[],
  config: Pick<
    QuizEventConfig,
    'eventId' | 'admissionSettlementVersion' | 'expectedRoomIds'
  >
): string[] {
  if (
    config.admissionSettlementVersion === 'v2_edge_manifest' &&
    !isArchiveEventId(config.eventId)
  )
    invalid('Event ID cannot be used as a manifest archive key');
  const eventPrefix = `${config.eventId}:`;
  const seen = new Set<string>();
  const roomIds: string[] = [];
  for (let i = 0; i < rawRoomIds.length; i++) {
    const trimmed = requireNonEmptyString(
      rawRoomIds[i],
      `roomIds[${i}]`,
      MAX_ID_LENGTH
    );
    if (!trimmed.startsWith(eventPrefix)) {
      invalid(
        `roomIds[${i}] must be scoped to config.eventId (${config.eventId}:...)`
      );
    }
    if (
      config.admissionSettlementVersion === 'v2_edge_manifest' &&
      !isArchiveRoomId(trimmed)
    ) {
      invalid('Room ID cannot be used as a manifest archive key');
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      roomIds.push(trimmed);
    }
  }
  if (config.admissionSettlementVersion === 'v2_edge_manifest') {
    if (
      rawRoomIds.length !== roomIds.length ||
      JSON.stringify(roomIds) !== JSON.stringify(config.expectedRoomIds)
    ) {
      invalid('Expected room manifest must exactly match provisioned rooms');
    }
    // The candidate proof uses the coordinator's sorted room manifest.
    const coordinatorOrder = [...roomIds].sort();
    if (roomIds.some((id, index) => id !== coordinatorOrder[index])) {
      invalid('Expected room manifest must use coordinator room order');
    }
  }
  return roomIds;
}
