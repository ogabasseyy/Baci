import type { ExecuteApprovalResponse } from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from './auth-context';
import type { ReminderOrderContext } from './reminder-payload';
import { signMerchantAgentServerProof } from './server-proof';

export class DispatchAdmissionRejectedError extends Error {
  readonly reason: string;
  readonly currentState?: Record<string, unknown>;
  constructor(reason: string, currentState?: Record<string, unknown>) {
    super(`Dispatch admission rejected: ${reason}`);
    this.name = 'DispatchAdmissionRejectedError';
    this.reason = reason;
    this.currentState = currentState;
  }
}

export class DispatchAdmissionRpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DispatchAdmissionRpcError';
  }
}

export class ReminderTransportFailureError extends Error {
  readonly deliveryUncertain: boolean;
  constructor(message: string, deliveryUncertain: boolean) {
    super(message);
    this.name = 'ReminderTransportFailureError';
    this.deliveryUncertain = deliveryUncertain;
  }
}

export async function completeReminderDispatch(
  ctx: MerchantAgentAuthContext,
  params: {
    approvalId: string;
    attemptId: string;
    outcome: 'accepted' | 'failed_before_dispatch' | 'delivery_uncertain';
    providerMessageId: string;
    receipt: Record<string, unknown> | null;
  }
): Promise<{ ok: boolean; outcome?: string; error?: string }> {
  const { data, error } = await ctx.supabase.rpc(
    'complete_merchant_agent_reminder_dispatch',
    {
      p_approval_id: params.approvalId,
      p_merchant_id: ctx.merchantId,
      p_attempt_id: params.attemptId,
      p_outcome: params.outcome,
      p_provider_message_id: params.providerMessageId || null,
      p_receipt_json: params.receipt,
      p_server_proof: signMerchantAgentServerProof({
        action: 'complete_reminder',
        merchantId: ctx.merchantId,
        userId: ctx.userId,
        payload: {
          approval_id: params.approvalId,
          attempt_id: params.attemptId,
          merchant_id: ctx.merchantId,
          outcome: params.outcome,
          provider_message_id: params.providerMessageId,
          receipt_json: params.receipt,
        },
      }),
    }
  );
  if (error) {
    return { ok: false, error: error.message };
  }
  const row = (data ?? {}) as { outcome?: string };
  return { ok: true, outcome: row.outcome };
}

export function deliveryUncertainResponse(
  orderCtx: ReminderOrderContext,
  errorCode: string,
  message: string,
  paymentLinkOverride?: string
): { status: number; body: ExecuteApprovalResponse } {
  return {
    status: 202,
    body: {
      outcome: 'delivery_uncertain',
      errorCode,
      message,
      paymentLink: paymentLinkOverride ?? orderCtx.paymentLink,
      whatsappShareUrl: orderCtx.whatsappShareUrl,
    },
  };
}

export async function handleReminderDispatchError(
  ctx: MerchantAgentAuthContext,
  params: {
    approvalId: string;
    attemptId: string;
    orderCtx: ReminderOrderContext;
    activeErr: unknown;
    transportAdmitted: boolean;
  }
): Promise<{ status: number; body: ExecuteApprovalResponse }> {
  const { approvalId, attemptId, orderCtx, activeErr, transportAdmitted } =
    params;

  if (activeErr instanceof DispatchAdmissionRejectedError) {
    return {
      status: 409,
      body: {
        outcome:
          activeErr.reason === 'stale_state' ? 'stale' : 'already_finalized',
        errorCode:
          activeErr.reason === 'stale_state' ? 'STALE_STATE' : 'CLAIM_INVALID',
        message:
          activeErr.reason === 'stale_state'
            ? 'Order changed before dispatch; reminder was not sent.'
            : 'Reminder approval claim expired before dispatch.',
        currentState: activeErr.currentState,
      },
    };
  }

  if (activeErr instanceof DispatchAdmissionRpcError) {
    logger.warn({
      message: 'Merchant agent reminder admission RPC failed',
      approvalId,
      error: activeErr.message,
    });
    const reconcile = await completeReminderDispatch(ctx, {
      approvalId,
      attemptId,
      outcome: 'failed_before_dispatch',
      providerMessageId: '',
      receipt: null,
    });
    if (reconcile.ok && reconcile.outcome === 'failed_before_dispatch') {
      return {
        status: 503,
        body: {
          outcome: 'invalid_operation',
          errorCode: 'ADMISSION_UNCONFIRMED',
          message:
            'Could not confirm dispatch admission; no reminder was sent. You can safely retry.',
          paymentLink: orderCtx.paymentLink,
          whatsappShareUrl: orderCtx.whatsappShareUrl,
        },
      };
    }
    return deliveryUncertainResponse(
      orderCtx,
      'ADMISSION_UNCONFIRMED',
      'Dispatch admission could not be confirmed. Verify before retrying or share the payment link.'
    );
  }

  const isDeliveryUncertain =
    activeErr instanceof ReminderTransportFailureError
      ? activeErr.deliveryUncertain
      : transportAdmitted;

  logger.warn({
    message: 'Merchant agent reminder transport failed',
    approvalId,
    transportAdmitted,
    isDeliveryUncertain,
    error: activeErr instanceof Error ? activeErr.message : String(activeErr),
  });

  const failureOutcome = isDeliveryUncertain
    ? 'delivery_uncertain'
    : 'failed_before_dispatch';
  const completion = await completeReminderDispatch(ctx, {
    approvalId,
    attemptId,
    outcome: failureOutcome,
    providerMessageId: '',
    receipt: null,
  });

  if (
    !completion.ok ||
    (completion.outcome !== failureOutcome &&
      completion.outcome !== 'already_completed')
  ) {
    logger.warn({
      message: 'Merchant agent reminder failure completion unconfirmed',
      approvalId,
      failureOutcome,
      completionOutcome: completion.outcome,
      error: completion.error,
    });
    return deliveryUncertainResponse(
      orderCtx,
      'COMPLETION_UNCONFIRMED',
      'Reminder status could not be confirmed after dispatch error. Verify before retrying or share the payment link.'
    );
  }

  if (isDeliveryUncertain) {
    return deliveryUncertainResponse(
      orderCtx,
      'DELIVERY_UNCERTAIN',
      'Email delivery status is uncertain; do not resend automatically.'
    );
  }

  return {
    status: 502,
    body: {
      outcome: 'invalid_operation',
      errorCode: 'EMAIL_SEND_FAILED',
      message: 'Could not send payment reminder email.',
      paymentLink: orderCtx.paymentLink,
      whatsappShareUrl: orderCtx.whatsappShareUrl,
    },
  };
}

export async function finalizeReminderAcceptance(
  ctx: MerchantAgentAuthContext,
  params: {
    approvalId: string;
    attemptId: string;
    orderCtx: ReminderOrderContext;
    recipientEmail: string;
    providerMessageId: string;
  }
): Promise<{ status: number; body: ExecuteApprovalResponse }> {
  const { approvalId, attemptId, orderCtx, recipientEmail, providerMessageId } =
    params;
  const receipt = {
    toolName: 'sendPaymentReminder',
    orderId: orderCtx.orderId,
    orderNumber: orderCtx.orderNumber,
    channel: 'email',
    recipientEmail,
    paymentLink: orderCtx.paymentLink,
    whatsappShareUrl: orderCtx.whatsappShareUrl,
  };
  const completion = await completeReminderDispatch(ctx, {
    approvalId,
    attemptId,
    outcome: 'accepted',
    providerMessageId,
    receipt,
  });
  if (
    !completion.ok ||
    (completion.outcome !== 'executed' &&
      completion.outcome !== 'already_completed')
  ) {
    logger.warn({
      message: 'Merchant agent reminder acceptance completion unconfirmed',
      approvalId,
      completionOutcome: completion.outcome,
      error: completion.error,
    });
    return deliveryUncertainResponse(
      orderCtx,
      'COMPLETION_UNCONFIRMED',
      'Reminder was accepted, but saving the confirmation receipt failed. Do not resend automatically; share the payment link if needed.'
    );
  }
  return {
    status: 200,
    body: {
      outcome: 'executed',
      receipt,
      paymentLink: orderCtx.paymentLink,
      whatsappShareUrl: orderCtx.whatsappShareUrl,
    },
  };
}
