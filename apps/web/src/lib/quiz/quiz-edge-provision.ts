import { z } from 'zod';
import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from '@/lib/quiz/quiz-edge-config';

const edgeVariantSchema = z.object({
  id: z.string().min(1),
  slotId: z.string().min(1),
  prompt: z.string().min(1),
  options: z.array(
    z.object({ id: z.string().min(1), label: z.string().min(1) })
  ),
  answerKeyHash: z.string().min(1),
  active: z.boolean(),
});

const edgeProvisionPayloadSchema = z.object({
  roomIds: z.array(z.string().min(1)).min(1).max(256),
  config: z.object({
    eventId: z.string().min(1),
    merchantId: z.string().min(1),
    mode: z.enum(['test', 'live']),
    contractVersion: z.literal(2),
    rulesVersion: z.string().min(1),
    questionCount: z.number().int().positive(),
    timePerQuestionSeconds: z.number().int().positive(),
    maxAttempts: z.number().int().positive(),
    startsAtMs: z.number().finite(),
    endsAtMs: z.number().finite(),
    status: z.enum([
      'draft',
      'scheduled',
      'active',
      'finalizing',
      'completed',
      'cancelled',
    ]),
    slots: z
      .array(
        z.object({
          id: z.string().min(1),
          slotIndex: z.number().int().positive(),
          active: z.boolean(),
          variants: z.array(edgeVariantSchema).min(1),
        })
      )
      .min(1),
  }),
});

const edgeInitRoomsResponseSchema = z.object({
  ok: z.literal(true),
  roomCount: z.number().int().positive(),
});

export interface QuizEdgeProvisionSupabase {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

export interface QuizEdgeLaunchConfig {
  endsAt: string;
  maxAttempts: number;
  mode: 'test' | 'live';
  questionCount: number;
  rulesVersion: string;
  startsAt: string;
  status: 'scheduled' | 'active';
  timePerQuestionSeconds: number;
}

export type QuizEdgeProvisionResult =
  | { ok: true; roomCount: number }
  | { code: string; message: string; ok: false };

const PROVISION_TIMEOUT_MS = 10_000;

export function isQuizEdgeProvisioningConfigured(): boolean {
  return Boolean(getQuizEdgeWorkerUrl() && getQuizInternalCoordinatorSecret());
}

export async function rollbackQuizEdgeDraftBackendMode(args: {
  eventId: string;
  merchantId: string;
  supabase: QuizEdgeProvisionSupabase;
}): Promise<boolean> {
  try {
    const { error } = await args.supabase.rpc(
      'reset_quiz_edge_rooms_draft_v2',
      { p_event_id: args.eventId, p_merchant_id: args.merchantId }
    );
    if (error) {
      logger.error({
        code: error.code,
        event: 'quiz_edge_provision_rollback_failed',
        eventId: args.eventId,
        merchantId: args.merchantId,
        message: 'reset_quiz_edge_rooms_draft_v2 RPC returned an error',
      });
      return false;
    }
    return true;
  } catch (cause) {
    logger.error({
      cause: cause instanceof Error ? cause.message : String(cause),
      event: 'quiz_edge_provision_rollback_failed',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message: 'reset_quiz_edge_rooms_draft_v2 RPC threw unexpectedly',
    });
    return false;
  }
}

function mapPrepareRpcError(code?: string): QuizEdgeProvisionResult {
  // Defensive mapping for `guard_quiz_event_backend_mode_lock_v2` (QZ060);
  // draft-only gating normally returns QZ061 first for non-draft events.
  if (code === 'QZ060')
    return {
      code: 'QUIZ_BACKEND_MODE_LOCKED',
      message: 'Cannot switch backend mode after players have checked in.',
      ok: false,
    };
  if (code === 'QZ061')
    return {
      code: 'QUIZ_EVENT_NOT_DRAFT',
      message: 'Quiz event is no longer a draft and cannot be re-provisioned.',
      ok: false,
    };
  if (code === 'QZ003')
    return {
      code: 'QUIZ_QUESTION_POOL_INCOMPLETE',
      message: 'Quiz question pool is incomplete for Edge Rooms provisioning.',
      ok: false,
    };
  if (code === '22023')
    return {
      code: 'QUIZ_EDGE_CONFIG_INVALID',
      message:
        'Invalid Edge Rooms configuration (room count must be between 1 and 256).',
      ok: false,
    };
  return {
    code: 'QUIZ_EDGE_PROVISION_FAILED',
    message: 'Could not prepare quiz rooms in the database.',
    ok: false,
  };
}

function formatRollbackSuffix(rolledBack: boolean): string {
  return rolledBack ? '' : ' (automatic draft reset also failed)';
}

export async function provisionQuizEdgeRooms(args: {
  eventId: string;
  expectedRoomCount: number;
  fetchImpl?: typeof fetch;
  launchConfig?: QuizEdgeLaunchConfig;
  merchantId: string;
  supabase: QuizEdgeProvisionSupabase;
}): Promise<QuizEdgeProvisionResult> {
  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!edgeBaseUrl || !coordinatorSecret) {
    return {
      code: 'QUIZ_EDGE_NOT_CONFIGURED',
      message:
        'Cloudflare Edge Quiz Rooms are not configured on this server (missing QUIZ_EDGE_WORKER_URL or QUIZ_INTERNAL_COORDINATOR_SECRET).',
      ok: false,
    };
  }

  const rpcArgs: Record<string, unknown> = {
    p_event_id: args.eventId,
    p_expected_room_count: args.expectedRoomCount,
    p_merchant_id: args.merchantId,
    ...(args.launchConfig
      ? {
          p_ends_at: args.launchConfig.endsAt,
          p_max_attempts: args.launchConfig.maxAttempts,
          p_mode: args.launchConfig.mode,
          p_question_count: args.launchConfig.questionCount,
          p_rules_version: args.launchConfig.rulesVersion,
          p_starts_at: args.launchConfig.startsAt,
          p_target_status: args.launchConfig.status,
          p_time_per_question_seconds: args.launchConfig.timePerQuestionSeconds,
        }
      : {}),
  };

  const { data, error } = await args.supabase.rpc(
    'prepare_quiz_edge_rooms_v2',
    rpcArgs
  );
  if (error) {
    logger.error({
      code: error.code,
      event: 'prepare_quiz_edge_rooms_v2_failed',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message: 'prepare_quiz_edge_rooms_v2 RPC failed',
    });
    return mapPrepareRpcError(error.code);
  }

  const parsed = edgeProvisionPayloadSchema.safeParse(data);
  if (!parsed.success) {
    logger.error({
      event: 'prepare_quiz_edge_rooms_v2_invalid_payload',
      eventId: args.eventId,
      issues: parsed.error.issues,
      merchantId: args.merchantId,
      message: 'prepare_quiz_edge_rooms_v2 returned an invalid payload',
    });
    const rolledBack = await rollbackQuizEdgeDraftBackendMode(args);
    return {
      code: 'QUIZ_EDGE_PROVISION_INVALID_PAYLOAD',
      message: `Quiz question pool is incomplete for Edge Rooms provisioning${formatRollbackSuffix(rolledBack)}.`,
      ok: false,
    };
  }

  const fetchFn = args.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(`${edgeBaseUrl}/api/quiz/admin/init-rooms`, {
      body: JSON.stringify(parsed.data),
      headers: {
        Authorization: `Bearer ${coordinatorSecret}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(PROVISION_TIMEOUT_MS),
    });

    if (!response.ok) {
      let workerErrorCode: string | undefined;
      if (response.status === 409) {
        try {
          const errBody = (await response.json()) as { code?: unknown };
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
        status: response.status,
        workerErrorCode,
      });
      if (response.status === 409) {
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
      const rolledBack = await rollbackQuizEdgeDraftBackendMode(args);
      return {
        code: 'QUIZ_EDGE_INIT_ROOMS_FAILED',
        message: `Cloudflare Edge Worker rejected room provisioning (HTTP ${response.status})${formatRollbackSuffix(rolledBack)}.`,
        ok: false,
      };
    }

    let ackJson: unknown;
    try {
      ackJson = await response.json();
    } catch {
      ackJson = null;
    }
    const ack = edgeInitRoomsResponseSchema.safeParse(ackJson);
    if (!ack.success || ack.data.roomCount !== parsed.data.roomIds.length) {
      logger.error({
        actualRoomCount: ack.success ? ack.data.roomCount : null,
        event: 'quiz_edge_init_rooms_invalid_response',
        eventId: args.eventId,
        expectedRoomCount: parsed.data.roomIds.length,
        merchantId: args.merchantId,
        message:
          'Cloudflare Worker init-rooms returned an invalid or partial acknowledgement',
      });
      const rolledBack = await rollbackQuizEdgeDraftBackendMode(args);
      return {
        code: 'QUIZ_EDGE_INIT_ROOMS_FAILED',
        message: `Cloudflare Edge Worker did not confirm all quiz rooms were initialized${formatRollbackSuffix(rolledBack)}.`,
        ok: false,
      };
    }

    // Re-affirm the winning attempt's backend_mode and expected_room_count in
    // Postgres after Worker commit so an overlapping losing activation (which
    // received 409 without rolling back) cannot leave a stale room count in DB.
    const { error: confirmError } = await args.supabase.rpc(
      'prepare_quiz_edge_rooms_v2',
      rpcArgs
    );
    if (confirmError && confirmError.code !== 'QZ061') {
      logger.error({
        code: confirmError.code,
        event: 'prepare_quiz_edge_rooms_v2_confirm_failed',
        eventId: args.eventId,
        merchantId: args.merchantId,
        message:
          'Failed to re-affirm winning expected_room_count after Worker commit',
      });
      return mapPrepareRpcError(confirmError.code);
    }

    return { ok: true, roomCount: ack.data.roomCount };
  } catch (cause) {
    logger.error({
      cause: cause instanceof Error ? cause.message : String(cause),
      event: 'quiz_edge_init_rooms_network_error',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message: 'Cloudflare Worker init-rooms request failed',
    });
    const rolledBack = await rollbackQuizEdgeDraftBackendMode(args);
    return {
      code: 'QUIZ_EDGE_INIT_ROOMS_FAILED',
      message: `Could not reach Cloudflare Edge Worker to initialize quiz rooms${formatRollbackSuffix(rolledBack)}.`,
      ok: false,
    };
  }
}
