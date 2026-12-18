/**
 * Juicyway Payment Verification
 *
 * Uses GET /payment-sessions/{id} first so scoped gateway keys
 * (`gateway.session.read`) can verify payment status without requiring
 * broad `/payments/{id}` permissions, falling back to GET /payments/{id}
 * if the session endpoint returns 403/404.
 */

import { getPayment, getPaymentSession } from './payments';
import {
  JUICYWAY_STATUSES,
  type JuicywayPaymentStatus,
  type JuicywayResult,
} from './types';

export interface JuicywayVerifiedPayment {
  id: string;
  amount: number;
  currency: string;
  status: JuicywayPaymentStatus;
  reference?: string;
}

function normalizeJuicywayPaymentStatus(
  value: unknown
): JuicywayPaymentStatus | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  // Juicyway's stablecoin capture docs return "captured" as a non-terminal
  // state while awaiting on-chain settlement.
  if (normalized === 'captured') {
    return 'processing';
  }

  return (JUICYWAY_STATUSES as readonly string[]).includes(normalized)
    ? (normalized as JuicywayPaymentStatus)
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractVerifiedPaymentFromRecord(
  candidate: Record<string, unknown>,
  fallbackId: string
): JuicywayVerifiedPayment | null {
  const status = normalizeJuicywayPaymentStatus(candidate.status);

  if (!status) {
    return null;
  }

  if (
    typeof candidate.amount !== 'number' ||
    !Number.isFinite(candidate.amount)
  ) {
    return null;
  }

  const currency =
    typeof candidate.currency === 'string' ? candidate.currency.trim() : '';
  if (!currency) {
    return null;
  }

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : fallbackId,
    amount: candidate.amount,
    currency,
    status,
    ...(typeof candidate.reference === 'string' &&
    candidate.reference.length > 0
      ? { reference: candidate.reference }
      : {}),
  };
}

function toVerifiedPayment(
  raw: unknown,
  fallbackId: string
): JuicywayVerifiedPayment | null {
  if (!isRecord(raw)) {
    return null;
  }

  // Prefer the nested payment object when complete; otherwise validate the
  // outer session object as a single source without mixing fields across both.
  if (isRecord(raw.payment)) {
    const nested = extractVerifiedPaymentFromRecord(raw.payment, fallbackId);
    if (nested) {
      return nested;
    }
  }

  return extractVerifiedPaymentFromRecord(raw, fallbackId);
}

/**
 * Verify a payment status.
 *
 * When a distinct `sessionId` is provided, the session endpoint is queried
 * with `sessionId` first and `paymentId` is reserved for the `/payments/{id}`
 * fallback.
 */
export async function verifyPayment(
  paymentId: string,
  sessionId?: string,
  signal?: AbortSignal
): Promise<
  JuicywayResult<{
    success: boolean;
    status: JuicywayPaymentStatus;
    payment: JuicywayVerifiedPayment;
  }>
> {
  const hasDistinctSessionId = Boolean(sessionId && sessionId !== paymentId);
  const sessionLookupId = sessionId || paymentId;
  const sessionResult = await getPaymentSession(sessionLookupId, signal);

  if (sessionResult.success) {
    const payment = toVerifiedPayment(sessionResult.data, paymentId);
    if (!payment) {
      return {
        success: false,
        error: 'Invalid payment status returned by Juicyway',
        code: 'INVALID_RESPONSE',
      };
    }

    return {
      success: true,
      data: {
        success: payment.status === 'succeeded',
        status: payment.status,
        payment,
      },
    };
  }

  // Fall back to GET /payments/{paymentId} only on 403/404 from the session
  // endpoint, or when an optional distinct sessionId failed UUID validation.
  const canFallback =
    sessionResult.code === 'HTTP_404' ||
    sessionResult.code === 'HTTP_403' ||
    (hasDistinctSessionId && sessionResult.code === 'VALIDATION_ERROR');

  if (!canFallback) {
    return sessionResult;
  }

  const paymentResult = await getPayment(paymentId);

  if (!paymentResult.success) {
    return paymentResult;
  }

  const payment = toVerifiedPayment(paymentResult.data, paymentId);
  if (!payment) {
    return {
      success: false,
      error: 'Invalid payment status returned by Juicyway',
      code: 'INVALID_RESPONSE',
    };
  }

  return {
    success: true,
    data: {
      success: payment.status === 'succeeded',
      status: payment.status,
      payment,
    },
  };
}
