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
  completeReminderDispatch,
  DispatchAdmissionRejectedError,
  DispatchAdmissionRpcError,
  deliveryUncertainResponse,
  finalizeReminderAcceptance,
  handleReminderDispatchError,
  ReminderTransportFailureError,
} from './reminder-dispatch-helpers';
import {
  loadReminderOrderContext,
  type ReminderOrderContext,
  ReminderOrderQueryError,
} from './reminder-payload';
import { signMerchantAgentServerProof } from './server-proof';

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
      clientReference: begin.client_reference,
      maxAttemptsPerSender: 1,
      beforeTransportDispatch: admitTransportDispatch,
      skipAudit: true,
    });
    if (capturedAdmissionError) throw capturedAdmissionError;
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
    return handleReminderDispatchError(ctx, {
      approvalId: input.approvalId,
      attemptId,
      orderCtx,
      activeErr: capturedAdmissionError ?? err,
      transportAdmitted,
    });
  }

  return finalizeReminderAcceptance(ctx, {
    approvalId: input.approvalId,
    attemptId,
    orderCtx,
    recipientEmail,
    providerMessageId,
  });
}
