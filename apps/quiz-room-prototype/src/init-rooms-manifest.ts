import type { QuizEventConfig } from './contracts';
import {
  invalid,
  requireBoundedArray,
  requireInt,
  requireNonEmptyString,
} from './init-rooms-input';
import { isArchiveRoomId } from './is-archive-room-id';

export const MAX_INIT_ROOMS = 256;
export const MAX_ID_LENGTH = 128;

export function parseManifestSettlementConfig(
  raw: Record<string, unknown>
): Pick<
  QuizEventConfig,
  | 'admissionSettlementVersion'
  | 'expectedRoomIds'
  | 'deviceCap'
  | 'maxEntrants'
  | 'edgeAdmissionEnabled'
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
    | 'edgeAdmissionEnabled'
  > = {};
  if (version !== undefined) settlement.admissionSettlementVersion = version;
  if (raw.edgeAdmissionEnabled !== undefined) {
    if (
      typeof raw.edgeAdmissionEnabled !== 'boolean' ||
      version !== 'v2_edge_manifest'
    )
      invalid('Edge admission requires a manifest event');
    settlement.edgeAdmissionEnabled = raw.edgeAdmissionEnabled;
  }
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
    if (settlement.edgeAdmissionEnabled && settlement.maxEntrants === null)
      invalid('Edge admission requires a positive entrant cap');
    if (raw.deviceCap !== 1) invalid('deviceCap must be 1 for edge admission');
    settlement.deviceCap = 1;
  }
  return settlement;
}
