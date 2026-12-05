import { z } from 'zod';
import { logger } from '@/lib/logger';
import type {
  QuizEdgeProvisionResult,
  QuizEdgeProvisionSupabase,
} from '@/lib/quiz/quiz-edge-provision';

const edgeInitRoomsResponseSchema = z.object({
  ok: z.literal(true),
  roomCount: z.number().int().positive(),
});

function mapWorkerConflictResponse(
  workerErrorCode: string | undefined
): QuizEdgeProvisionResult {
  if (workerErrorCode === 'QUIZ_PROVISIONING_IN_PROGRESS') {
    return {
      code: 'QUIZ_EDGE_INIT_ROOMS_IN_PROGRESS',
      message:
        'Cloudflare Edge room provisioning is already in progress for this event; please wait for the active provisioning attempt to finish.',
      ok: false,
    };
  }
  if (workerErrorCode === 'QUIZ_COORDINATOR_ALREADY_FROZEN') {
    return {
      code: 'QUIZ_EDGE_COORDINATOR_ALREADY_FROZEN',
      message:
        'Cloudflare Edge rooms are already frozen for this event with a different configuration; launch with the frozen configuration or create a new draft.',
      ok: false,
    };
  }
  return {
    code: 'QUIZ_EDGE_INIT_ROOMS_CONFLICT',
    message:
      'Cloudflare Edge room provisioning was superseded by another attempt for this event.',
    ok: false,
  };
}

export const expiredImmediateQuizLaunch = {
  code: 'QUIZ_EDGE_IMMEDIATE_WINDOW_EXPIRED',
  message:
    'The original immediate launch window expired. Create a new draft to launch again.',
  ok: false as const,
};

export const pendingEdgeProvisioning = {
  code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
  message:
    'Quiz room preparation was retained. Retry the launch with the same settings.',
  ok: false as const,
};

export async function handleInitRoomsWorkerResponse(args: {
  confirmationRpc?: 'prepare_quiz_edge_immediate_launch_v3';
  eventId: string;
  expectedRoomCount: number;
  mapPrepareRpcError: (code: string | undefined) => QuizEdgeProvisionResult;
  merchantId: string;
  response: Response;
  rpcArgs: Record<string, unknown>;
  supabase: QuizEdgeProvisionSupabase;
}): Promise<QuizEdgeProvisionResult> {
  if (!args.response.ok) {
    let workerErrorCode: string | undefined;
    if (args.response.status === 409 || args.response.status >= 500) {
      try {
        const errBody = (await args.response.json()) as { code?: unknown };
        if (typeof errBody.code === 'string') {
          workerErrorCode = errBody.code;
        }
      } catch {
        workerErrorCode = undefined;
      }
    }
    logger.error({
      event: 'quiz_edge_init_rooms_http_error',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message: 'Cloudflare Worker init-rooms returned non-2xx status',
      status: args.response.status,
      workerErrorCode,
    });
    if (args.response.status === 409) {
      return mapWorkerConflictResponse(workerErrorCode);
    }
    if (args.response.status === 408 || args.response.status >= 500) {
      const retryAfter = args.response.headers.get('Retry-After');
      const delaySeconds = retryAfter && /^\d+$/.test(retryAfter);
      const retryDate =
        retryAfter?.endsWith(' GMT') &&
        new Date(retryAfter).toUTCString() === retryAfter;
      if (retryAfter && (delaySeconds || retryDate)) {
        return {
          ...pendingEdgeProvisioning,
          message: delaySeconds
            ? `Quiz room preparation was retained. Retry the launch with the same settings in ${retryAfter} seconds.`
            : pendingEdgeProvisioning.message,
          retryAfter,
        };
      }
      return pendingEdgeProvisioning;
    }
    return {
      code: 'QUIZ_EDGE_INIT_ROOMS_FAILED',
      message: `Cloudflare Edge Worker rejected room provisioning (HTTP ${args.response.status}).`,
      ok: false,
    };
  }

  let ackJson: unknown;
  try {
    ackJson = await args.response.json();
  } catch {
    ackJson = null;
  }
  const ack = edgeInitRoomsResponseSchema.safeParse(ackJson);
  if (!ack.success || ack.data.roomCount !== args.expectedRoomCount) {
    logger.error({
      actualRoomCount: ack.success ? ack.data.roomCount : null,
      event: 'quiz_edge_init_rooms_invalid_response',
      eventId: args.eventId,
      expectedRoomCount: args.expectedRoomCount,
      merchantId: args.merchantId,
      message:
        'Cloudflare Worker init-rooms returned an invalid or partial acknowledgement',
    });
    return pendingEdgeProvisioning;
  }

  // Re-affirm the winning attempt's backend_mode and expected_room_count in
  // Postgres after Worker commit so an overlapping losing activation (which
  // received 409 without rolling back) cannot leave a stale room count in DB.
  const { error: confirmError } = await args.supabase.rpc(
    args.confirmationRpc ?? 'prepare_quiz_edge_rooms_v3',
    args.rpcArgs
  );
  if (confirmError && confirmError.code !== 'QZ061') {
    logger.error({
      code: confirmError.code,
      event: 'prepare_quiz_edge_rooms_v3_confirm_failed',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message:
        'Failed to re-affirm winning expected_room_count after Worker commit',
    });
    return args.mapPrepareRpcError(confirmError.code);
  }

  return { ok: true, roomCount: ack.data.roomCount };
}
