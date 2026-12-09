import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from '@/lib/quiz/quiz-edge-config';
import { expiredImmediateQuizLaunch } from '@/lib/quiz/quiz-edge-provision-response';
import { quizEdgeProvisionPayloadSchema } from '@/schemas/quiz-edge-provision-payload';
import { initializeQuizEdgeRooms } from './initialize-quiz-edge-rooms';
import { quizArchiveLaunchApprovalRequired } from './quiz-archive-launch-approval';

export interface QuizEdgeProvisionSupabase {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

export type QuizSettlementVersion = 'v1_pg_admissions' | 'v2_edge_manifest';
export interface QuizEdgeLaunchConfig {
  immediateDurationSeconds?: number;
  endsAt: string;
  maxAttempts: number;
  mode: 'test' | 'live';
  questionCount: number;
  rulesVersion: string;
  startsAt: string;
  status: 'scheduled' | 'active';
  timePerQuestionSeconds: number;
  timerMode?: 'per_question' | 'total_time_only';
}

export type QuizEdgeProvisionResult =
  | {
      ok: true;
      roomCount: number;
      preparedTiming?: { startsAt: string; endsAt: string };
    }
  | { code: string; message: string; ok: false; retryAfter?: string };

export function isQuizEdgeProvisioningConfigured(): boolean {
  return Boolean(getQuizEdgeWorkerUrl() && getQuizInternalCoordinatorSecret());
}

function mapPrepareRpcError(
  code?: string,
  immediate = false
): QuizEdgeProvisionResult {
  if (immediate && code === 'QZ060')
    return {
      code: 'QUIZ_EDGE_IMMEDIATE_INTENT_MISMATCH',
      message: 'Retry with the original quiz settings or create a new draft.',
      ok: false,
    };
  if (code === 'QZ076') return expiredImmediateQuizLaunch;
  if (code === 'QZ077')
    return {
      code: 'QUIZ_EDGE_ADMISSION_DISABLED',
      message: 'Quiz edge admission is temporarily paused.',
      ok: false,
    };
  if (code === quizArchiveLaunchApprovalRequired.rpcCode)
    return quizArchiveLaunchApprovalRequired.failure;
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

export async function provisionQuizEdgeRooms(args: {
  eventId: string;
  expectedRoomCount: number;
  admissionSettlementVersion?: QuizSettlementVersion;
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

  const immediateDuration = args.launchConfig?.immediateDurationSeconds;
  const immediate = immediateDuration !== undefined;
  const admissionEnabled = process.env.QUIZ_EDGE_ADMISSION_ENABLED === 'true';
  const prepareRpc = immediate
    ? 'prepare_quiz_edge_immediate_launch_v3'
    : 'prepare_quiz_edge_rooms_v3';
  const rpcArgs: Record<string, unknown> = {
    p_event_id: args.eventId,
    p_expected_room_count: args.expectedRoomCount,
    ...(args.admissionSettlementVersion && {
      p_admission_settlement_version: args.admissionSettlementVersion,
    }),
    p_merchant_id: args.merchantId,
    ...(args.launchConfig
      ? {
          p_max_attempts: args.launchConfig.maxAttempts,
          p_mode: args.launchConfig.mode,
          p_question_count: args.launchConfig.questionCount,
          p_rules_version: args.launchConfig.rulesVersion,
          ...(immediate
            ? {
                p_duration_seconds: immediateDuration,
                p_allow_edge_admission: admissionEnabled,
              }
            : {
                p_starts_at: args.launchConfig.startsAt,
                p_ends_at: args.launchConfig.endsAt,
                p_target_status: args.launchConfig.status,
              }),
          p_time_per_question_seconds: args.launchConfig.timePerQuestionSeconds,
        }
      : {}),
  };

  const { data, error } = await args.supabase.rpc(prepareRpc, rpcArgs);
  if (error) {
    logger.error({
      code: error.code,
      event: 'prepare_quiz_edge_rooms_v3_failed',
      eventId: args.eventId,
      merchantId: args.merchantId,
      message: 'prepare_quiz_edge_rooms_v3 RPC failed',
    });
    return mapPrepareRpcError(error.code, immediate);
  }
  const parsed = quizEdgeProvisionPayloadSchema.safeParse(data);
  const pinValid =
    parsed.success &&
    (!immediate ||
      (parsed.data.immediateLaunchToken &&
        parsed.data.config.eventId === args.eventId &&
        parsed.data.config.merchantId === args.merchantId &&
        parsed.data.config.status === 'active' &&
        parsed.data.config.mode === args.launchConfig?.mode &&
        parsed.data.roomIds.length === args.expectedRoomCount &&
        parsed.data.config.endsAtMs - parsed.data.config.startsAtMs ===
          immediateDuration * 1000)) &&
    (parsed.data.config.admissionSettlementVersion ?? 'v1_pg_admissions') ===
      (args.admissionSettlementVersion ?? 'v1_pg_admissions') &&
    (parsed.data.config.admissionSettlementVersion !== 'v2_edge_manifest' ||
      (parsed.data.config.mode === 'live' &&
        parsed.data.config.deviceCap === 1 &&
        parsed.data.config.maxEntrants !== undefined &&
        parsed.data.config.eventId === args.eventId &&
        parsed.data.config.merchantId === args.merchantId &&
        parsed.data.roomIds.length === args.expectedRoomCount &&
        new Set(parsed.data.roomIds).size === parsed.data.roomIds.length &&
        JSON.stringify(parsed.data.config.expectedRoomIds) ===
          JSON.stringify(parsed.data.roomIds)));
  if (!parsed.success || !pinValid) {
    logger.error({
      event: 'prepare_quiz_edge_rooms_v3_invalid_payload',
      eventId: args.eventId,
      issues: parsed.success ? [] : parsed.error.issues,
      merchantId: args.merchantId,
      message: 'prepare_quiz_edge_rooms_v3 returned an invalid payload',
    });
    return {
      code: 'QUIZ_EDGE_PROVISION_INVALID_PAYLOAD',
      message: 'Quiz question pool is incomplete for Edge Rooms provisioning.',
      ok: false,
    };
  }

  if (parsed.data.config.edgeAdmissionEnabled && !admissionEnabled) {
    return {
      code: 'QUIZ_EDGE_ADMISSION_DISABLED',
      message: 'Quiz edge admission is temporarily paused.',
      ok: false,
    };
  }
  const { immediateLaunchToken, ...baseWorkerPayload } = parsed.data;
  const workerPayload =
    args.launchConfig?.timerMode === 'total_time_only'
      ? {
          ...baseWorkerPayload,
          config: {
            ...baseWorkerPayload.config,
            timerMode: 'total_time_only' as const,
          },
        }
      : baseWorkerPayload;
  const result = await initializeQuizEdgeRooms({
    body: JSON.stringify(workerPayload),
    confirmationRpc: immediate
      ? 'prepare_quiz_edge_immediate_launch_v3'
      : undefined,
    coordinatorSecret,
    edgeBaseUrl,
    eventId: args.eventId,
    expectedRoomCount: workerPayload.roomIds.length,
    fetchImpl: args.fetchImpl ?? fetch,
    mapPrepareRpcError: (code) => mapPrepareRpcError(code, immediate),
    merchantId: args.merchantId,
    rpcArgs: immediate
      ? { ...rpcArgs, p_expected_launch_token: immediateLaunchToken }
      : rpcArgs,
    supabase: args.supabase,
  });
  return result.ok && immediate
    ? {
        ...result,
        preparedTiming: {
          startsAt: new Date(workerPayload.config.startsAtMs).toISOString(),
          endsAt: new Date(workerPayload.config.endsAtMs).toISOString(),
        },
      }
    : result;
}
