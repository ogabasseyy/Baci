import type { ExecuteApprovalResponse } from '@baci/shared/contracts';
import {
  generatePaymentReminderEmail,
  generatePaymentReminderText,
} from '@/lib/email-templates';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/zeptomail';
import {
  ZEPTOMAIL_DELIVERY_OUTCOME_UNKNOWN_CODE,
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE,
} from '@/lib/zeptomail-transport';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  loadReminderOrderContext,
  type ReminderOrderContext,
  ReminderOrderQueryError,
} from './reminder-payload';
import { signMerchantAgentServerProof } from './server-proof';

class DispatchAdmissionRejectedError extends Error {
  readonly reason: string;
  readonly currentState?: Record<string, unknown>;
  constructor(reason: string, currentState?: Record<string, unknown>) {
    super(`Dispatch admission rejected: ${reason}`);
    this.name = 'DispatchAdmissionRejectedError';
    this.reason = reason;
    this.currentState = currentState;
  }
}

class DispatchAdmissionRpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DispatchAdmissionRpcError';
  }
}

class ReminderTransportFailureError extends Error {
  readonly deliveryUncertain: boolean;
  constructor(message: string, deliveryUncertain: boolean) {
    super(message);
    this.name = 'ReminderTransportFailureError';
    this.deliveryUncertain = deliveryUncertain;
  }
}

async function completeReminderDispatch(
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

function deliveryUncertainResponse(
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

export async function executeReminderApprovalDispatch(
  ctx: MerchantAgentAuthContext,
  input: { approvalId: string; orderId: string; idempotencyKey: string }
): Promise<{ status: number; body: ExecuteApprovalResponse }> {
  let orderCtx: ReminderOrderContext | null;
  try {
    orderCtx = await loadReminderOrderContext(ctx, input.orderId);
  } catch (err) {
    logger.warn({
      message: 'Failed to load reminder order context',
      approvalId: input.approvalId,
      orderId: input.orderId,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 503,
      body: {
        outcome: 'invalid_operation',
        errorCode:
          err instanceof ReminderOrderQueryError
            ? 'REMINDER_CONTEXT_LOAD_FAILED'
            : 'REMINDER_LOAD_ERROR',
        message: 'Could not load order details for reminder. Please try again.',
      },
    };
  }

  if (!orderCtx) {
    return {
      status: 404,
      body: { outcome: 'not_found', message: 'Order not found' },
    };
  }

  const beginProof = signMerchantAgentServerProof({
    action: 'begin_reminder',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: input.approvalId,
      dva_summary: orderCtx.dvaSummary,
      idempotency_key: input.idempotencyKey,
      merchant_id: ctx.merchantId,
      payment_link: orderCtx.paymentLink,
    },
  });

  const { data: beginData, error: beginError } = await ctx.supabase.rpc(
    'begin_merchant_agent_reminder_dispatch',
    {
      p_approval_id: input.approvalId,
      p_merchant_id: ctx.merchantId,
      p_idempotency_key: input.idempotencyKey,
      p_payment_link: orderCtx.paymentLink,
      p_dva_summary: orderCtx.dvaSummary,
      p_server_proof: beginProof,
    }
  );

  if (beginError) {
    return {
      status: beginError.code === '42501' ? 403 : 400,
      body: {
        outcome: 'invalid_operation',
        errorCode: beginError.code,
        message: beginError.message,
      },
    };
  }

  const begin = (beginData ?? {}) as {
    outcome?: string;
    attempt_id?: string;
    client_reference?: string;
    recipient_email?: string | null;
    receipt?: Record<string, unknown>;
    current_state?: Record<string, unknown>;
    payment_link?: string;
  };

  if (begin.outcome === 'replayed') {
    return {
      status: 200,
      body: {
        outcome: 'replayed',
        receipt: begin.receipt,
        paymentLink: orderCtx.paymentLink,
        whatsappShareUrl: orderCtx.whatsappShareUrl,
      },
    };
  }
  if (begin.outcome === 'stale') {
    return {
      status: 409,
      body: {
        outcome: 'stale',
        errorCode: 'STALE_STATE',
        message: 'Order state changed before sending reminder.',
        currentState: begin.current_state,
      },
    };
  }
  if (begin.outcome === 'delivery_uncertain') {
    return deliveryUncertainResponse(
      orderCtx,
      'DELIVERY_UNCERTAIN',
      'Reminder dispatch was already sent to the email provider. Verify delivery or share the payment link.',
      begin.payment_link
    );
  }
  if (begin.outcome !== 'claimed' || !begin.attempt_id) {
    return {
      status: begin.outcome === 'in_progress' ? 409 : 410,
      body: {
        outcome:
          (begin.outcome as ExecuteApprovalResponse['outcome']) ??
          'already_finalized',
      },
    };
  }

  const attemptId = begin.attempt_id;
  const recipientEmail = begin.recipient_email ?? null;
  let transportAdmitted = false;
  let capturedAdmissionError:
    | DispatchAdmissionRejectedError
    | DispatchAdmissionRpcError
    | null = null;

  const admitTransportDispatch = async () => {
    const markProof = signMerchantAgentServerProof({
      action: 'mark_reminder_dispatched',
      merchantId: ctx.merchantId,
      userId: ctx.userId,
      payload: {
        approval_id: input.approvalId,
        attempt_id: attemptId,
        merchant_id: ctx.merchantId,
      },
    });
    const { data: markData, error: markError } = await ctx.supabase.rpc(
      'mark_merchant_agent_reminder_dispatched',
      {
        p_approval_id: input.approvalId,
        p_merchant_id: ctx.merchantId,
        p_attempt_id: attemptId,
        p_server_proof: markProof,
      }
    );
    if (markError) {
      const rpcErr = new DispatchAdmissionRpcError(markError.message);
      capturedAdmissionError = rpcErr;
      throw rpcErr;
    }
    const mark = (markData ?? {}) as {
      admitted?: boolean;
      reason?: string;
      current_state?: Record<string, unknown>;
    };
    // MUST THROW unless explicitly admitted: zeptomail-retry proceeds on any resolved Promise.
    if (mark.admitted !== true) {
      const rejectedErr = new DispatchAdmissionRejectedError(
        mark.reason || 'admission_denied',
        mark.current_state
      );
      capturedAdmissionError = rejectedErr;
      throw rejectedErr;
    }
    transportAdmitted = true;
  };

  if (!recipientEmail) {
    // Automated WhatsApp dispatch is not implemented; never mark an unsent
    // reminder as accepted or log an `order_reminders` row. Release the claim
    // cleanly and return the manual share URL so the merchant can share directly.
    await completeReminderDispatch(ctx, {
      approvalId: input.approvalId,
      attemptId,
      outcome: 'failed_before_dispatch',
      providerMessageId: '',
      receipt: null,
    });
    return {
      status: 400,
      body: {
        outcome: 'invalid_operation',
        errorCode: 'WHATSAPP_MANUAL_SHARE_ONLY',
        message:
          'Automated WhatsApp reminders are not enabled. Use the share link below to message the customer directly.',
        paymentLink: orderCtx.paymentLink,
        whatsappShareUrl: orderCtx.whatsappShareUrl,
      },
    };
  }

  let providerMessageId = '';
  try {
    const emailData = {
      orderNumber: orderCtx.orderNumber,
      customerName: orderCtx.customerName,
      items: orderCtx.items,
      totalAmount: orderCtx.total,
      amountPaid: orderCtx.amountPaid,
      balanceDue: orderCtx.balanceDue,
      paymentLink: orderCtx.paymentLink,
      merchantName: ctx.businessName,
      merchantUrl: orderCtx.merchantUrl,
      currency: orderCtx.currency,
      supportEmail: ctx.merchantMeta.supportEmail ?? undefined,
      merchantTin: ctx.merchantMeta.taxIdentificationNumber ?? undefined,
      merchantRcNumber: ctx.merchantMeta.cacRcNumber ?? undefined,
      virtualAccount: orderCtx.dvaSummary,
    };

    const sendResult = await sendEmail({
      to: recipientEmail,
      toName: orderCtx.customerName,
      subject: `Payment Reminder - Order #${orderCtx.orderNumber}`,
      textContent: generatePaymentReminderText(emailData),
      htmlContent: generatePaymentReminderEmail(emailData),
      replyTo: ctx.merchantMeta.supportEmail ?? undefined,
      emailType: 'orders',
      fromName: ctx.merchantMeta.emailSenderName || ctx.businessName,
      merchantId: ctx.merchantId,
      clientReference: begin.client_reference,
      maxAttemptsPerSender: 1,
      beforeTransportDispatch: admitTransportDispatch,
      auditContext: {
        merchantId: ctx.merchantId,
        orderId: orderCtx.orderId,
        customerId: orderCtx.customerId,
        metadata: { trigger: 'merchant_agent_payment_reminder' },
      },
    });
    // sendEmail catches throws from beforeTransportDispatch and returns a failure object;
    // rethrow the captured typed admission error so 409 stale_state / RPC reconciliation run.
    if (capturedAdmissionError) {
      throw capturedAdmissionError;
    }
    if (!sendResult.success) {
      const isDeliveryUnknown =
        sendResult.deliveryOutcome === 'unknown' ||
        sendResult.errorCode === ZEPTOMAIL_DELIVERY_OUTCOME_UNKNOWN_CODE;
      const isConfirmedPreSendOrRejected =
        !transportAdmitted ||
        sendResult.errorCode === ZEPTOMAIL_REQUEST_NOT_SENT_CODE ||
        (!isDeliveryUnknown && typeof sendResult.errorCode === 'string');
      throw new ReminderTransportFailureError(
        sendResult.error || 'Email send failed',
        isDeliveryUnknown || !isConfirmedPreSendOrRejected
      );
    }
    providerMessageId = sendResult.messageId ?? '';
  } catch (err) {
    const activeErr = capturedAdmissionError ?? err;
    if (activeErr instanceof DispatchAdmissionRejectedError) {
      return {
        status: 409,
        body: {
          outcome:
            activeErr.reason === 'stale_state' ? 'stale' : 'already_finalized',
          errorCode:
            activeErr.reason === 'stale_state'
              ? 'STALE_STATE'
              : 'CLAIM_INVALID',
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
        approvalId: input.approvalId,
        error: activeErr.message,
      });
      const reconcile = await completeReminderDispatch(ctx, {
        approvalId: input.approvalId,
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
      approvalId: input.approvalId,
      transportAdmitted,
      isDeliveryUncertain,
      error: activeErr instanceof Error ? activeErr.message : String(activeErr),
    });

    const failureOutcome = isDeliveryUncertain
      ? 'delivery_uncertain'
      : 'failed_before_dispatch';
    const completion = await completeReminderDispatch(ctx, {
      approvalId: input.approvalId,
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
        approvalId: input.approvalId,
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

  const receipt = {
    toolName: 'sendPaymentReminder',
    orderId: orderCtx.orderId,
    orderNumber: orderCtx.orderNumber,
    channel: recipientEmail ? 'email' : 'whatsapp',
    recipientEmail,
    paymentLink: orderCtx.paymentLink,
    whatsappShareUrl: orderCtx.whatsappShareUrl,
  };

  const completion = await completeReminderDispatch(ctx, {
    approvalId: input.approvalId,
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
      approvalId: input.approvalId,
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
