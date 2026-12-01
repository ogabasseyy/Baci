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

function isJuicywayPaymentStatus(
  value: unknown
): value is JuicywayPaymentStatus {
  return (
    typeof value === 'string' &&
    (JUICYWAY_STATUSES as readonly string[]).includes(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toVerifiedPayment(
  raw: unknown,
  fallbackId: string
): JuicywayVerifiedPayment | null {
  if (!isRecord(raw)) {
    return null;
  }

  const nestedPayment = isRecord(raw.payment) ? raw.payment : null;
  const candidate = nestedPayment ?? raw;
  const status = isJuicywayPaymentStatus(candidate.status)
    ? candidate.status
    : isJuicywayPaymentStatus(raw.status)
      ? raw.status
      : null;

  if (!status) {
    return null;
  }

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : fallbackId,
    amount:
      typeof candidate.amount === 'number' && Number.isFinite(candidate.amount)
        ? candidate.amount
        : 0,
    currency: typeof candidate.currency === 'string' ? candidate.currency : '',
    status,
    ...(typeof candidate.reference === 'string'
      ? { reference: candidate.reference }
      : typeof raw.reference === 'string'
        ? { reference: raw.reference }
        : {}),
  };
}

/**
 * Verify a payment status
 */
export async function verifyPayment(paymentId: string): Promise<
  JuicywayResult<{
    success: boolean;
    status: JuicywayPaymentStatus;
    payment: JuicywayVerifiedPayment;
  }>
> {
  const sessionResult = await getPaymentSession(paymentId);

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

  if (sessionResult.code !== 'HTTP_404' && sessionResult.code !== 'HTTP_403') {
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
