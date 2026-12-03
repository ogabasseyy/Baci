import { NextResponse } from 'next/server';
import {
  quizRpcClientErrorResponse,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-helpers';
import { getQuizInternalCoordinatorSecret } from '@/lib/quiz/quiz-edge-config';
import {
  hashNormalizedQuizEmail,
  releaseOriginAdmissionOnEdge,
  syncOriginAdmissionToEdge,
} from '@/lib/quiz/quiz-player-pass';

export {
  finalizePostCommitEdgeAdmission,
  reconcileInvalidProjectionOnEdge,
} from './finalize-edge-admission';

export interface PreReservedEdgeAdmission {
  customerId: string;
  merchantId: string;
  coordinatorSecret: string;
  edgeCheckInRequestId: string;
  reused: boolean;
}

export type PreReserveEdgeOutcome =
  | {
      ok: true;
      reserved: PreReservedEdgeAdmission | null;
      normalizedEmailHash?: string;
    }
  | { ok: false; response: NextResponse };

interface MinimalCustomerLimitChain {
  maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>;
}

interface MinimalCustomerOrderChain {
  order: (
    col: string,
    opts: { ascending: boolean }
  ) => MinimalCustomerOrderChain;
  limit: (count: number) => MinimalCustomerLimitChain;
}

interface MinimalCustomerFilterChain extends MinimalCustomerOrderChain {
  is?: (col: string, val: null) => MinimalCustomerOrderChain;
  maybeSingle?: () => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface MinimalSupabaseClient {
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
        eq: (col: string, val: string) => MinimalCustomerFilterChain;
      };
    };
  };
}

export async function selectActiveCustomer(
  supabase: MinimalSupabaseClient,
  userId: string,
  merchantId: string
): Promise<{ data: unknown; error: unknown; skipped?: boolean }> {
  const customerQuery = supabase.from?.('customers');
  if (!customerQuery) return { data: null, error: null, skipped: true };
  const byMerchant = customerQuery
    .select('id, email')
    .eq('user_id', userId)
    .eq('merchant_id', merchantId);
  const active =
    typeof byMerchant.is === 'function'
      ? byMerchant.is('deleted_at', null)
      : byMerchant;
  return await active
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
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

  const {
    data: customerRow,
    error: customerError,
    skipped,
  } = await selectActiveCustomer(
    params.supabase,
    params.userId,
    guardCtx.merchant_id
  );
  if (skipped) {
    return { ok: true, reserved: null };
  }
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

  const merchantId = guardCtx.merchant_id;
  let edgeCheckInRequestId = params.checkInRequestId;
  const attemptSync = (reqId: string) =>
    syncOriginAdmissionToEdge({
      edgeBaseUrl: params.edgeBaseUrl,
      coordinatorSecret,
      eventId: params.eventId,
      merchantId,
      customerId,
      userId: params.userId,
      deviceHash: params.deviceHash,
      checkInRequestId: reqId,
      normalizedEmailHash,
      provisional: true,
      retentionExpiresAtMs: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });

  let synced = await attemptSync(edgeCheckInRequestId);
  if (
    !synced.ok &&
    synced.status === 409 &&
    synced.nextCheckInRequestId &&
    synced.nextCheckInRequestId !== edgeCheckInRequestId
  ) {
    // Previous attempt with this client startRequestId was cancelled via
    // cancelled_chk_req tombstone; reuse the edge-persisted replacement
    // generation ID so retries reconcile any provisional reservation across
    // finalization outages while preserving delayed-request fencing.
    edgeCheckInRequestId = synced.nextCheckInRequestId;
    synced = await attemptSync(edgeCheckInRequestId);
  }
  if (!synced.ok) {
    if (synced.status >= 500) {
      // Reconcile uncertain timeout/5xx pre-reservations before returning so a
      // 7-day provisional reservation never strands the customer when no PG row exists.
      await releaseOriginAdmissionOnEdge({
        edgeBaseUrl: params.edgeBaseUrl,
        coordinatorSecret,
        eventId: params.eventId,
        customerId,
        checkInRequestId: edgeCheckInRequestId,
        rootCheckInRequestId: params.checkInRequestId,
        deviceHash: params.deviceHash,
        normalizedEmailHash,
      });
    }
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
    reserved: {
      customerId,
      merchantId: guardCtx.merchant_id,
      coordinatorSecret,
      edgeCheckInRequestId,
      reused: synced.reused,
    },
    normalizedEmailHash,
  };
}

/**
 * Reconciles an RPC error from `check_in_quiz_event_v2`: releases the edge
 * reservation only when PostgreSQL confirmed rejection (client error) or when a
 * post-error lookup confirms no admission row was committed. Fails closed on
 * uncertain transport/outage errors so a committed admission is never unlocked.
 */
export async function handleCheckInRpcError(params: {
  supabase: MinimalSupabaseClient;
  reserved: PreReservedEdgeAdmission | null;
  edgeBaseUrl: string;
  eventId: string;
  rootCheckInRequestId: string;
  deviceHash: string;
  normalizedEmailHash?: string;
  error: unknown;
}): Promise<{ response: NextResponse; releaseFailed: boolean }> {
  const clientError = quizRpcClientErrorResponse(params.error);
  let releaseFailed = false;
  if (params.reserved) {
    let shouldRelease = clientError !== null;
    if (!shouldRelease) {
      const query = params.supabase.from?.('quiz_event_admissions');
      if (query) {
        try {
          const filter = query
            .select('id')
            .eq('event_id', params.eventId)
            .eq('customer_id', params.reserved.customerId);
          const res =
            typeof filter.maybeSingle === 'function'
              ? await filter.maybeSingle()
              : await filter.limit(1).maybeSingle();
          shouldRelease = res.error === null && res.data === null;
        } catch {
          shouldRelease = false;
        }
      }
    }
    if (shouldRelease) {
      const released = await releaseOriginAdmissionOnEdge({
        edgeBaseUrl: params.edgeBaseUrl,
        coordinatorSecret: params.reserved.coordinatorSecret,
        eventId: params.eventId,
        customerId: params.reserved.customerId,
        checkInRequestId: params.reserved.edgeCheckInRequestId,
        rootCheckInRequestId: params.rootCheckInRequestId,
        deviceHash: params.deviceHash,
        normalizedEmailHash: params.normalizedEmailHash,
      });
      releaseFailed = !released;
    }
  }
  return { response: clientError ?? rpcErrorResponse(), releaseFailed };
}
