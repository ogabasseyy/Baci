import type { QuizEventConfig } from './contracts';
import { invalid, requireNonEmptyString } from './init-rooms-input';
import { MAX_ID_LENGTH } from './init-rooms-manifest';
import { isArchiveEventId } from './is-archive-event-id';
import { isArchiveRoomId } from './is-archive-room-id';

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
