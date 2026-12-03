import { NextResponse } from 'next/server';
import { rpcErrorResponse } from '@/app/api/quiz/_shared/route-helpers';
import {
  finalizeOriginAdmissionOnEdge,
  hashNormalizedQuizEmail,
  releaseOriginAdmissionOnEdge,
  syncOriginAdmissionToEdge,
} from '@/lib/quiz/quiz-player-pass';
import {
  type MinimalSupabaseClient,
  type PreReservedEdgeAdmission,
  selectActiveCustomer,
} from './pre-reserve-edge';

async function resolveEventEndsAtMsForReconcile(
  supabase: MinimalSupabaseClient | undefined,
  merchantId: string,
  eventId: string,
  rawData: unknown
): Promise<number | null> {
  const rawObj =
    rawData && typeof rawData === 'object'
      ? (rawData as { endsAt?: unknown })
      : null;
  const rawEndsAtMs =
    typeof rawObj?.endsAt === 'string' ? Date.parse(rawObj.endsAt) : Number.NaN;
  if (Number.isFinite(rawEndsAtMs)) return rawEndsAtMs;
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('list_quiz_events_v2', {
      p_merchant_id: merchantId,
    });
    if (error || !data || typeof data !== 'object') return null;
    const events = Array.isArray(data)
      ? data
      : Array.isArray((data as { events?: unknown }).events)
        ? ((data as { events: unknown[] }).events ?? [])
        : [];
    const match = events.find(
      (e): e is { id?: unknown; endsAt?: unknown; ends_at?: unknown } =>
        Boolean(e) &&
        typeof e === 'object' &&
        (e as { id?: unknown }).id === eventId
    );
    const candidate =
      typeof match?.endsAt === 'string'
        ? match.endsAt
        : typeof match?.ends_at === 'string'
          ? match.ends_at
          : null;
    const parsed = candidate ? Date.parse(candidate) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Finalizes a committed PostgreSQL admission on edge even when the RPC projection
 * failed schema validation so the provisional record never expires after 30s.
 * Resolves the event end time or retains fail-closed indefinitely without a bounded guess.
 */
export async function reconcileInvalidProjectionOnEdge(params: {
  supabase?: MinimalSupabaseClient;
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
      ? (params.rawData as { admissionId?: unknown })
      : null;
  const endsAtMs = await resolveEventEndsAtMsForReconcile(
    params.supabase,
    params.reserved.merchantId,
    params.eventId,
    params.rawData
  );
  const retentionExpiresAtMs =
    endsAtMs !== null
      ? endsAtMs + 7 * 24 * 60 * 60 * 1000
      : Number.MAX_SAFE_INTEGER;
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
 * If the committed customer row changed (e.g. soft-delete + replacement), releases
 * the stale reservation and syncs the committed customer directly. Otherwise, if
 * email changed, updates the existing provisional reservation before finalization.
 */
export async function finalizePostCommitEdgeAdmission(params: {
  supabase: MinimalSupabaseClient;
  reserved: PreReservedEdgeAdmission;
  edgeBaseUrl: string;
  eventId: string;
  merchantId: string;
  userId: string;
  customerId: string;
  admissionId: string;
  deviceHash: string;
  checkInRequestId: string;
  preReservedEmailHash?: string;
  retentionExpiresAtMs: number;
}): Promise<
  { ok: true; emailHash?: string } | { ok: false; response: NextResponse }
> {
  let effectiveEmailHash = params.preReservedEmailHash;
  const {
    data: row,
    error,
    skipped,
  } = await selectActiveCustomer(
    params.supabase,
    params.userId,
    params.merchantId
  );
  if (!skipped) {
    if (error) {
      // PostgreSQL already committed: durably retain the edge admission before
      // returning an error so the 30s provisional reservation never expires.
      if (params.customerId !== params.reserved.customerId) {
        if (!params.reserved.reused) {
          await releaseOriginAdmissionOnEdge({
            edgeBaseUrl: params.edgeBaseUrl,
            coordinatorSecret: params.reserved.coordinatorSecret,
            eventId: params.eventId,
            customerId: params.reserved.customerId,
            checkInRequestId: params.checkInRequestId,
          });
        }
        await syncOriginAdmissionToEdge({
          edgeBaseUrl: params.edgeBaseUrl,
          coordinatorSecret: params.reserved.coordinatorSecret,
          eventId: params.eventId,
          merchantId: params.merchantId,
          customerId: params.customerId,
          userId: params.userId,
          admissionId: params.admissionId,
          deviceHash: params.deviceHash,
          checkInRequestId: params.checkInRequestId,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        });
      } else {
        await finalizeOriginAdmissionOnEdge({
          edgeBaseUrl: params.edgeBaseUrl,
          coordinatorSecret: params.reserved.coordinatorSecret,
          eventId: params.eventId,
          customerId: params.reserved.customerId,
          checkInRequestId: params.checkInRequestId,
          admissionId: params.admissionId,
          deviceHash: params.deviceHash,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        });
      }
      return { ok: false, response: rpcErrorResponse() };
    }
    const currentEmailHash =
      row &&
      typeof row === 'object' &&
      typeof (row as { email?: unknown }).email === 'string'
        ? (hashNormalizedQuizEmail((row as { email: string }).email) ??
          undefined)
        : undefined;
    effectiveEmailHash = currentEmailHash;
  }

  if (params.customerId !== params.reserved.customerId) {
    if (!params.reserved.reused) {
      await releaseOriginAdmissionOnEdge({
        edgeBaseUrl: params.edgeBaseUrl,
        coordinatorSecret: params.reserved.coordinatorSecret,
        eventId: params.eventId,
        customerId: params.reserved.customerId,
        checkInRequestId: params.checkInRequestId,
      });
    }
    const syncedCommitted = await syncOriginAdmissionToEdge({
      edgeBaseUrl: params.edgeBaseUrl,
      coordinatorSecret: params.reserved.coordinatorSecret,
      eventId: params.eventId,
      merchantId: params.merchantId,
      customerId: params.customerId,
      userId: params.userId,
      admissionId: params.admissionId,
      deviceHash: params.deviceHash,
      checkInRequestId: params.checkInRequestId,
      normalizedEmailHash: effectiveEmailHash,
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });
    if (!syncedCommitted.ok) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: syncedCommitted.error, code: syncedCommitted.code },
          { status: syncedCommitted.status }
        ),
      };
    }
    return { ok: true, emailHash: effectiveEmailHash };
  }

  if (effectiveEmailHash !== params.preReservedEmailHash) {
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
      ...(effectiveEmailHash
        ? { normalizedEmailHash: effectiveEmailHash }
        : {}),
      ...(params.preReservedEmailHash
        ? { clearEmailHash: params.preReservedEmailHash }
        : {}),
      provisional: true,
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
