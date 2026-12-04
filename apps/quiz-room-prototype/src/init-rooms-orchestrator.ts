import { type QuizEventConfig, QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { usesEdgeAdmissions } from './room-admission-config';

export interface InitRoomsFetchStub {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

export interface OrchestrateInitRoomsParams {
  roomIds: readonly string[];
  config: QuizEventConfig;
  getCoordinatorStub: (eventId: string) => InitRoomsFetchStub;
  getRoomStub: (roomId: string) => InitRoomsFetchStub;
  now?: () => number;
  batchSize?: number;
}

export interface OrchestrateInitRoomsResult {
  ok: true;
  eventId: string;
  roomCount: number;
}

const DEFAULT_INIT_BATCH_SIZE = 16;

async function readErrorCode(res: Response): Promise<string | undefined> {
  try {
    const errBody: unknown = await res.json();
    if (
      typeof errBody === 'object' &&
      errBody !== null &&
      'code' in errBody &&
      typeof errBody.code === 'string' &&
      errBody.code.length > 0
    ) {
      return errBody.code;
    }
  } catch {
    // Fall back to status-derived error code when body is not JSON.
  }
  return undefined;
}

type BeginInitResponse =
  | { status: 'already_frozen' }
  | { status: 'reserved'; provisioningEpoch: number };

function parseBeginInitResponse(raw: unknown): BeginInitResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new QuizRoomError(
      'QUIZ_COORDINATOR_INIT_BEGIN_FAILED',
      'Invalid begin provisioning response from coordinator',
      502
    );
  }
  const status = 'status' in raw ? raw.status : undefined;
  if (status === 'already_frozen') {
    return { status: 'already_frozen' };
  }
  const epoch = 'provisioningEpoch' in raw ? raw.provisioningEpoch : undefined;
  if (
    status === 'reserved' &&
    typeof epoch === 'number' &&
    Number.isInteger(epoch) &&
    epoch > 0
  ) {
    return { status: 'reserved', provisioningEpoch: epoch };
  }
  throw new QuizRoomError(
    'QUIZ_COORDINATOR_INIT_BEGIN_FAILED',
    'Coordinator begin response missing valid status or provisioningEpoch',
    502
  );
}

/**
 * Coordinates single-flight room provisioning across EventCoordinatorDO and
 * QuizRoomDO instances:
 * 1. Atomically checks freeze compatibility, acquires a lease, and seeds fresh
 *    control state on EventCoordinatorDO before initializing rooms.
 * 2. Fans out room `/internal/init` in bounded batches with epoch fencing and
 *    between-batch lease renewal.
 * 3. Commits the immutable freeze only after all rooms succeed, releasing the
 *    lease on failure so a draft retry can proceed.
 */
export async function orchestrateInitRooms(
  params: OrchestrateInitRoomsParams
): Promise<OrchestrateInitRoomsResult> {
  const { roomIds, config } = params;
  const now = params.now ?? (() => Date.now());
  const initBatchSize = params.batchSize ?? DEFAULT_INIT_BATCH_SIZE;
  const configDigest = await sha256Hex(JSON.stringify(config));
  const attemptId = crypto.randomUUID();
  const coordStub = params.getCoordinatorStub(config.eventId);

  const beginRes = await coordStub.fetch(
    'https://coord.internal/internal/init-rooms/begin',
    {
      method: 'POST',
      body: JSON.stringify({
        eventId: config.eventId,
        endsAtMs: config.endsAtMs,
        expectedRoomIds: roomIds,
        configDigest,
        attemptId,
        nowMs: now(),
      }),
    }
  );
  if (!beginRes.ok) {
    const beginErrorCode = await readErrorCode(beginRes);
    throw new QuizRoomError(
      beginErrorCode ??
        (beginRes.status === 409
          ? 'QUIZ_PROVISIONING_CONFLICT'
          : 'QUIZ_COORDINATOR_INIT_BEGIN_FAILED'),
      `Failed to begin room provisioning for ${config.eventId}`,
      beginRes.status
    );
  }
  const beginPayload = parseBeginInitResponse(await beginRes.json());
  if (beginPayload.status === 'already_frozen') {
    return {
      ok: true,
      eventId: config.eventId,
      roomCount: roomIds.length,
    };
  }

  const provisioningEpoch = beginPayload.provisioningEpoch;
  try {
    for (let i = 0; i < roomIds.length; i += initBatchSize) {
      if (i > 0) {
        const renewRes = await coordStub.fetch(
          'https://coord.internal/internal/init-rooms/renew',
          {
            method: 'POST',
            body: JSON.stringify({
              eventId: config.eventId,
              attemptId,
              nowMs: now(),
            }),
          }
        );
        if (!renewRes.ok) {
          throw new QuizRoomError(
            renewRes.status === 409
              ? 'QUIZ_PROVISIONING_LEASE_LOST'
              : 'QUIZ_COORDINATOR_RENEW_FAILED',
            `Failed to renew provisioning lease for ${config.eventId}`,
            renewRes.status
          );
        }
      }
      const chunk = roomIds.slice(i, i + initBatchSize);
      await Promise.all(
        chunk.map(async (roomId) => {
          const stub = params.getRoomStub(roomId);
          const res = await stub.fetch('https://room.internal/internal/init', {
            method: 'POST',
            headers: {
              'X-Quiz-Provisioning-Epoch': String(provisioningEpoch),
            },
            body: JSON.stringify(config),
          });
          if (!res.ok) {
            throw new QuizRoomError(
              res.status === 409
                ? 'QUIZ_ROOM_INIT_CONFLICT'
                : 'QUIZ_ROOM_INIT_FAILED',
              `Failed to init room ${roomId}`,
              res.status
            );
          }
        })
      );
    }

    const commitRes = await coordStub.fetch(
      'https://coord.internal/internal/init-rooms/commit',
      {
        method: 'POST',
        body: JSON.stringify({
          eventId: config.eventId,
          endsAtMs: config.endsAtMs,
          expectedRoomIds: roomIds,
          ...(usesEdgeAdmissions(config)
            ? { sourceControlRequired: true }
            : {}),
          configDigest,
          attemptId,
          nowMs: now(),
        }),
      }
    );
    if (!commitRes.ok) {
      throw new QuizRoomError(
        commitRes.status === 409
          ? 'QUIZ_COORDINATOR_ALREADY_FROZEN'
          : 'QUIZ_COORDINATOR_FREEZE_FAILED',
        `Failed to freeze coordinator for ${config.eventId}`,
        commitRes.status
      );
    }
  } catch (err) {
    await coordStub
      .fetch('https://coord.internal/internal/init-rooms/release', {
        method: 'POST',
        body: JSON.stringify({
          eventId: config.eventId,
          attemptId,
        }),
      })
      .catch(() => {
        // Best-effort lease release; lease also expires automatically via TTL.
      });
    throw err;
  }

  return {
    ok: true,
    eventId: config.eventId,
    roomCount: roomIds.length,
  };
}
