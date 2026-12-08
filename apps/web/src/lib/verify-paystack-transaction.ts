import { paystackTextIdPaymentIdentitySchema } from '@/schemas/paystack-text-id-payment-identity';
import { paystackMinorIntSchema } from '@/schemas/paystack-verification-numbers';
import { logger } from './logger';
import {
  type PaymentVerificationResponse,
  PaymentVerificationSchema,
  type PaystackResult,
} from './paystack';
import { paystackRequest } from './paystack-request';
import { selectPaystackRefundReference } from './select-paystack-refund-reference';

function normalizeMinorField(value: unknown): number | undefined {
  const parsed = paystackMinorIntSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function normalizePaystackMoneyFields(
  raw: PaymentVerificationResponse | TextIdPaymentVerificationResponse
): PaymentVerificationResponse | TextIdPaymentVerificationResponse {
  const record = raw as Record<string, unknown>;
  const amount = normalizeMinorField(record.amount);
  const requestedAmount = normalizeMinorField(record.requested_amount);
  const fees = normalizeMinorField(record.fees);

  let feesSplit = record.fees_split;
  if (
    feesSplit !== null &&
    typeof feesSplit === 'object' &&
    !Array.isArray(feesSplit)
  ) {
    const splitRecord = feesSplit as Record<string, unknown>;
    const paystackShare = normalizeMinorField(splitRecord.paystack);
    const integrationShare = normalizeMinorField(splitRecord.integration);
    const subaccountShare = normalizeMinorField(splitRecord.subaccount);
    feesSplit = {
      ...splitRecord,
      ...(paystackShare !== undefined ? { paystack: paystackShare } : {}),
      ...(integrationShare !== undefined
        ? { integration: integrationShare }
        : {}),
      ...(subaccountShare !== undefined ? { subaccount: subaccountShare } : {}),
    };
  }

  return {
    ...raw,
    ...(amount !== undefined ? { amount } : {}),
    ...(requestedAmount !== undefined
      ? { requested_amount: requestedAmount }
      : {}),
    ...(fees !== undefined ? { fees } : {}),
    ...(feesSplit !== undefined ? { fees_split: feesSplit } : {}),
  } as PaymentVerificationResponse | TextIdPaymentVerificationResponse;
}

export type TextIdPaymentVerificationResponse = Omit<
  PaymentVerificationResponse,
  'id'
> & { id: string };

/**
 * Verify a Paystack transaction
 *
 * Overload order is load-bearing: ReturnType resolves to the LAST
 * overload, and existing consumers type their mocks off it, so the
 * default numeric-ID variant stays last.
 */
export function verifyTransaction(
  reference: string,
  signal: AbortSignal | undefined,
  options: { textIds: true }
): Promise<PaystackResult<TextIdPaymentVerificationResponse>>;
export function verifyTransaction(
  reference: string,
  signal?: AbortSignal,
  options?: { textIds?: false }
): Promise<PaystackResult<PaymentVerificationResponse>>;
export async function verifyTransaction(
  reference: string,
  signal?: AbortSignal,
  options: { textIds?: boolean } = {}
): Promise<
  PaystackResult<
    PaymentVerificationResponse | TextIdPaymentVerificationResponse
  >
> {
  // Validate reference format to prevent SSRF attacks. Share the
  // webhook/recovery alphabet: dots and equals signs stay safe because the
  // reference is encoded into the request path below.
  if (selectPaystackRefundReference(reference, undefined) !== reference) {
    return {
      success: false,
      error: 'Invalid transaction reference format',
      code: 'VALIDATION_ERROR',
    };
  }

  // Opt-in decimal-text IDs for the refund reconcile identity check:
  // Paystack IDs are unsigned 64-bit, so a numeric parse would round
  // adjacent large IDs equal. Default callers keep numeric IDs.
  const quoteWirePaymentId = (raw: string): string =>
    raw.replace(/"id"\s*:\s*(\d+)/g, '"id":"$1"');
  const result = await paystackRequest<
    PaymentVerificationResponse | TextIdPaymentVerificationResponse
  >(`/transaction/verify/${encodeURIComponent(reference)}`, {
    signal,
    ...(options.textIds ? { preprocessResponseText: quoteWirePaymentId } : {}),
  });

  if (!result.success) {
    return result;
  }

  // Text-ID consumers validate the remaining fields for each outcome.
  // Keep the legacy response warning for callers using numeric IDs.
  if (options.textIds) {
    const parsed = paystackTextIdPaymentIdentitySchema.safeParse(result.data);
    if (!parsed.success) {
      logger.warn({
        message: 'Payment verification response validation warning',
        issues: parsed.error.issues,
      });
      return {
        success: false,
        error: 'Invalid Paystack transaction identity',
        code: 'INVALID_VERIFICATION_RESPONSE',
      };
    }

    return { success: true, data: result.data };
  }

  const parsed = PaymentVerificationSchema.safeParse(result.data);
  if (!parsed.success) {
    logger.warn({
      message: 'Payment verification response validation warning',
      issues: parsed.error.issues,
    });
    return {
      success: true,
      data: normalizePaystackMoneyFields(result.data),
    };
  }

  return {
    success: true,
    data: {
      ...result.data,
      ...parsed.data,
      customer: {
        ...result.data.customer,
        ...parsed.data.customer,
      },
      ...(parsed.data.authorization
        ? {
            authorization: {
              ...result.data.authorization,
              ...parsed.data.authorization,
            },
          }
        : {}),
      ...(parsed.data.fees_split
        ? {
            fees_split: {
              ...result.data.fees_split,
              ...parsed.data.fees_split,
            },
          }
        : {}),
    },
  };
}
