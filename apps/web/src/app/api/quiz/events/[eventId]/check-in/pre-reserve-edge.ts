import { NextResponse } from 'next/server';
import {
  quizRpcClientErrorResponse,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-helpers';
import { getQuizInternalCoordinatorSecret } from '@/lib/quiz/quiz-edge-config';
import {
  finalizeOriginAdmissionOnEdge,
  hashNormalizedQuizEmail,
  syncOriginAdmissionToEdge,
} from '@/lib/quiz/quiz-player-pass';

export interface PreReservedEdgeAdmission {
  customerId: string;
  coordinatorSecret: string;
  reused: boolean;
}

export type PreReserveEdgeOutcome =
  | {
      ok: true;
      reserved: PreReservedEdgeAdmission | null;
      normalizedEmailHash?: string;
    }
  | { ok: false; response: NextResponse };

interface MinimalSupabaseClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  from?: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: string
      ) => {
        eq: (
          col: string,
          val: string
        ) => {
          maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>;
        };
      };
    };
  };
}

/**
 * Reserves a live origin admission on the Cloudflare edge authority BEFORE
 * calling `check_in_quiz_event_v2` so an edge device/email conflict never
 * commits an orphaned row in PostgreSQL `quiz_event_admissions`.
 */
export async function preReserveOriginEdgeAdmission(params: {
  supabase: MinimalSupabaseClient;
  edgeBaseUrl: string;
  eventId: string;
  userId: string;
  deviceHash: string;
  checkInRequestId: string;
}): Promise<PreReserveEdgeOutcome> {
  const { data: guardData, error: guardError } = await params.supabase.rpc(
    'get_quiz_start_guard_context_v2',
    { p_event_id: params.eventId }
  );
  if (guardError) {
    return {
      ok: false,
      response: quizRpcClientErrorResponse(guardError) ?? rpcErrorResponse(),
    };
  }
  const guardCtx =
    guardData && typeof guardData === 'object'
      ? (guardData as {
          found?: unknown;
          merchant_id?: unknown;
          mode?: unknown;
        })
      : null;

  if (
    guardCtx?.found !== true ||
    guardCtx.mode !== 'live' ||
    typeof guardCtx.merchant_id !== 'string'
  ) {
    return { ok: true, reserved: null };
  }

  const coordinatorSecret = getQuizInternalCoordinatorSecret?.();
  if (!coordinatorSecret) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Quiz edge admission sync is not configured',
          code: 'QUIZ_EDGE_NOT_CONFIGURED',
        },
        { status: 503 }
      ),
    };
  }

  const customerQuery = params.supabase.from?.('customers');
  if (!customerQuery) {
    return { ok: true, reserved: null };
  }
  const { data: customerRow, error: customerError } = await customerQuery
    .select('id, email')
    .eq('user_id', params.userId)
    .eq('merchant_id', guardCtx.merchant_id)
    .maybeSingle();
  if (customerError) {
    return { ok: false, response: rpcErrorResponse() };
  }
  const customerId =
    customerRow &&
    typeof customerRow === 'object' &&
    typeof (customerRow as { id?: unknown }).id === 'string'
      ? (customerRow as { id: string }).id
      : null;
  if (!customerId) {
    return { ok: true, reserved: null };
  }

  const normalizedEmailHash =
    typeof (customerRow as { email?: unknown }).email === 'string'
      ? (hashNormalizedQuizEmail((customerRow as { email: string }).email) ??
        undefined)
      : undefined;

  const synced = await syncOriginAdmissionToEdge({
    edgeBaseUrl: params.edgeBaseUrl,
    coordinatorSecret,
    eventId: params.eventId,
    merchantId: guardCtx.merchant_id,
    customerId,
    userId: params.userId,
    deviceHash: params.deviceHash,
    checkInRequestId: params.checkInRequestId,
    normalizedEmailHash,
    provisional: true,
    retentionExpiresAtMs: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  if (!synced.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: synced.error, code: synced.code },
        { status: synced.status }
      ),
    };
  }
  return {
    ok: true,
    reserved: { customerId, coordinatorSecret, reused: synced.reused },
    normalizedEmailHash,
  };
}

/**
 * Finalizes a committed PostgreSQL admission on edge even when the RPC projection
 * failed schema validation so the provisional record never expires after 30s.
 */
const RECONCILE_FALLBACK_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export async function reconcileInvalidProjectionOnEdge(params: {
  reserved: PreReservedEdgeAdmission | null;
  edgeBaseUrl: string;
  eventId: string;
  checkInRequestId: string;
  deviceHash: string;
  rawData: unknown;
}): Promise<NextResponse> {
  if (!params.reserved) return rpcErrorResponse();
  const rawObj =
    params.rawData && typeof params.rawData === 'object'
      ? (params.rawData as { admissionId?: unknown; endsAt?: unknown })
      : null;
  const rawEndsAtMs =
    typeof rawObj?.endsAt === 'string' ? Date.parse(rawObj.endsAt) : Number.NaN;
  const retentionExpiresAtMs = Number.isFinite(rawEndsAtMs)
    ? rawEndsAtMs + 7 * 24 * 60 * 60 * 1000
    : Date.now() + RECONCILE_FALLBACK_RETENTION_MS;
  const reconciled = await finalizeOriginAdmissionOnEdge({
    edgeBaseUrl: params.edgeBaseUrl,
    coordinatorSecret: params.reserved.coordinatorSecret,
    eventId: params.eventId,
    customerId: params.reserved.customerId,
    checkInRequestId: params.checkInRequestId,
    deviceHash: params.deviceHash,
    ...(typeof rawObj?.admissionId === 'string'
      ? { admissionId: rawObj.admissionId }
      : {}),
    retentionExpiresAtMs,
  });
  if (!reconciled) {
    return NextResponse.json(
      {
        error: 'Could not reconcile quiz edge admission',
        code: 'QUIZ_ADMISSION_SYNC_UNAVAILABLE',
      },
      { status: 503 }
    );
  }
  return rpcErrorResponse();
}

/**
 * Re-reads the customer's current email after `check_in_quiz_event_v2` commits.
 * If the email changed between pre-reservation and RPC commit, syncs the new
 * email claim to edge before finalization so edge and player pass stay aligned.
 */
export async function finalizePostCommitEdgeAdmission(params: {
  supabase: MinimalSupabaseClient;
  reserved: PreReservedEdgeAdmission;
  edgeBaseUrl: string;
  eventId: string;
  merchantId: string;
  userId: string;
  admissionId: string;
  deviceHash: string;
  checkInRequestId: string;
  preReservedEmailHash?: string;
  retentionExpiresAtMs: number;
}): Promise<
  { ok: true; emailHash?: string } | { ok: false; response: NextResponse }
> {
  let effectiveEmailHash = params.preReservedEmailHash;
  const customerQuery = params.supabase.from?.('customers');
  if (customerQuery) {
    const { data: row, error } = await customerQuery
      .select('id, email')
      .eq('user_id', params.userId)
      .eq('merchant_id', params.merchantId)
      .maybeSingle();
    if (error) return { ok: false, response: rpcErrorResponse() };
    const currentEmailHash =
      row &&
      typeof row === 'object' &&
      typeof (row as { email?: unknown }).email === 'string'
        ? (hashNormalizedQuizEmail((row as { email: string }).email) ??
          undefined)
        : undefined;
    if (currentEmailHash && currentEmailHash !== params.preReservedEmailHash) {
      const resync = await syncOriginAdmissionToEdge({
        edgeBaseUrl: params.edgeBaseUrl,
        coordinatorSecret: params.reserved.coordinatorSecret,
        eventId: params.eventId,
        merchantId: params.merchantId,
        customerId: params.reserved.customerId,
        userId: params.userId,
        admissionId: params.admissionId,
        deviceHash: params.deviceHash,
        checkInRequestId: params.checkInRequestId,
        normalizedEmailHash: currentEmailHash,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      });
      if (!resync.ok) {
        return {
          ok: false,
          response: NextResponse.json(
            { error: resync.error, code: resync.code },
            { status: resync.status }
          ),
        };
      }
      effectiveEmailHash = currentEmailHash;
    }
  }
  const finalized = await finalizeOriginAdmissionOnEdge({
    edgeBaseUrl: params.edgeBaseUrl,
    coordinatorSecret: params.reserved.coordinatorSecret,
    eventId: params.eventId,
    customerId: params.reserved.customerId,
    checkInRequestId: params.checkInRequestId,
    admissionId: params.admissionId,
    deviceHash: params.deviceHash,
    retentionExpiresAtMs: params.retentionExpiresAtMs,
  });
  if (!finalized) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Could not finalize quiz edge admission',
          code: 'QUIZ_ADMISSION_SYNC_UNAVAILABLE',
        },
        { status: 503 }
      ),
    };
  }
  return { ok: true, emailHash: effectiveEmailHash };
}
