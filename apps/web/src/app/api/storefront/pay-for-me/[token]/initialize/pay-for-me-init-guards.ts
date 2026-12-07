import { NextResponse } from 'next/server';
import { initializeTransactionMetadata } from '@/lib/payments/initialize-transaction-metadata';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import type {
  PayForMeGatewayResult,
  PayForMePaymentContext,
} from './pay-for-me-context';

export { reconcilePendingCheckoutAttempt } from './pay-for-me-pending-reconcile';

const TERMINAL_ORDER_PAYMENT_STATUSES = new Set([
  'paid',
  'bnpl_approved',
  'cancelled',
  'canceled',
  'refunded',
  'failed',
  'abandoned',
  'expired',
  'declined',
  'reversed',
]);

function errorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

export function checkPayForMeOrderPlayabilityGuards(
  context: PayForMePaymentContext,
  options?: { allowExpiredDvaRecovery?: boolean }
): NextResponse | null {
  if (context.is_expired && !options?.allowExpiredDvaRecovery) {
    return errorJson('This payment link has expired', 'LINK_EXPIRED', 410);
  }
  const normalizedStatus = context.payment_status.trim().toLowerCase();
  if (
    context.is_cancelled ||
    TERMINAL_ORDER_PAYMENT_STATUSES.has(normalizedStatus) ||
    context.outstanding_balance <= 0
  ) {
    return errorJson(
      'This order is already settled or closed and can no longer be paid',
      'ORDER_NOT_PAYABLE',
      409
    );
  }
  if (context.oxygen_claimed || context.payment_method === 'oxygen') {
    return errorJson(
      'An Oxygen installment plan is already active for this order',
      'OXYGEN_IN_PROGRESS',
      409
    );
  }
  if (
    context.payment_method === 'credit_direct' ||
    normalizedStatus === 'bnpl_pending'
  ) {
    return errorJson(
      'A Credit Direct installment application is already in progress for this order.',
      'CREDIT_DIRECT_IN_PROGRESS',
      409
    );
  }
  return null;
}

export function checkPayForMePreProviderGuards(
  context: PayForMePaymentContext,
  input: PayForMeInitializeInput,
  gateway?: 'paystack' | 'korapay' | 'juicyway'
): NextResponse | null {
  const allowExpiredDvaRecovery =
    input.payment_type === 'dva' &&
    (!gateway || gateway === 'paystack') &&
    (Boolean(context.existing_dva) ||
      Boolean(context.has_dva_provisioning_fence));
  const playabilityGuard = checkPayForMeOrderPlayabilityGuards(context, {
    allowExpiredDvaRecovery,
  });
  if (playabilityGuard) {
    return playabilityGuard;
  }

  if (input.payment_type === 'dva') {
    if (context.pending_crypto_payment) {
      return errorJson(
        'A crypto transfer is already active for this order. Complete it before choosing another payment method.',
        'TRANSFER_INSTRUCTIONS_ACTIVE',
        409
      );
    }
    if (context.has_gateway_attempt && !context.existing_dva) {
      return errorJson(
        'A card payment attempt is already in progress for this order. Complete it instead of generating a bank transfer account.',
        'TRANSFER_INSTRUCTIONS_ACTIVE',
        409
      );
    }
    return null;
  }

  if (context.existing_dva) {
    return errorJson(
      'A bank transfer account is already active for this order. Complete the transfer or wait for it to expire before choosing another payment method.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (context.pending_crypto_payment) {
    if (gateway === 'juicyway') {
      return NextResponse.json(
        {
          success: true,
          gateway: 'juicyway',
          reference: context.pending_crypto_payment.reference,
          authorization_url: '',
          checkout_url: '',
          crypto_payment: context.pending_crypto_payment,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    return errorJson(
      'A crypto transfer is already active for this order. Complete it before choosing another payment method.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (gateway === 'juicyway' && context.pending_juicyway_session) {
    return null;
  }

  if (gateway === 'juicyway' && context.has_gateway_attempt) {
    return errorJson(
      'A card payment attempt is already in progress for this order. Complete it instead of starting a crypto transfer.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (context.has_gateway_attempt) {
    return errorJson(
      'A payment attempt is already in progress for this order. Complete or wait for it to finish before starting a new payment.',
      'PAYMENT_ATTEMPT_IN_PROGRESS',
      409
    );
  }

  return null;
}

export function buildPayForMeTxMetadata(
  gateway: 'paystack' | 'korapay' | 'juicyway',
  cryptoPayment?: PayForMeGatewayResult['crypto_payment'],
  authorizationUrl?: string
): Record<string, unknown> {
  return {
    ...initializeTransactionMetadata({ gateway, cryptoPayment }),
    ...((gateway === 'paystack' || gateway === 'korapay') &&
    authorizationUrl &&
    /^https:\/\//i.test(authorizationUrl)
      ? { pay_for_me_authorization_url: authorizationUrl }
      : {}),
    ...(gateway === 'juicyway' && cryptoPayment
      ? {
          crypto_chain: cryptoPayment.chain,
          crypto_currency: cryptoPayment.currency,
          ...(cryptoPayment.address
            ? {
                crypto_address: cryptoPayment.address,
                crypto_amount: cryptoPayment.crypto_amount,
                crypto_confirmation_time: cryptoPayment.confirmation_time,
              }
            : {}),
        }
      : {}),
  };
}

export function mapPayForMeTxError(message?: string): NextResponse {
  const isTransferActive = message?.includes('transfer_instructions_active');
  const isPaymentAttemptInProgress = message?.includes(
    'payment_attempt_in_progress'
  );
  const isCreditDirect = message?.includes('credit_direct_payment_in_progress');
  const isConflict =
    isTransferActive ||
    isPaymentAttemptInProgress ||
    isCreditDirect ||
    message?.includes('order_not_payable') ||
    message?.includes('oxygen_payment_in_progress');
  return errorJson(
    isTransferActive
      ? 'A bank or crypto transfer is already active for this order. Complete it before starting another payment.'
      : isPaymentAttemptInProgress
        ? 'A payment attempt is already in progress for this order. Complete or wait for it to finish before starting a new payment.'
        : isCreditDirect
          ? 'A Credit Direct installment application is already in progress for this order.'
          : 'Failed to initialize payment. Please try again.',
    isTransferActive
      ? 'TRANSFER_INSTRUCTIONS_ACTIVE'
      : isPaymentAttemptInProgress
        ? 'PAYMENT_ATTEMPT_IN_PROGRESS'
        : isCreditDirect
          ? 'CREDIT_DIRECT_IN_PROGRESS'
          : 'TRANSACTION_CREATE_FAILED',
    isConflict ? 409 : 500
  );
}
