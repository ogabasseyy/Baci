import { formatPayForMeRequesterDisplayName } from '@baci/shared';
import { formatCurrency as formatCurrencyForCode } from '@/lib/currency';
import {
  generateOrderConfirmationEmail,
  generateOrderConfirmationText,
} from '@/lib/email-templates';
import {
  generatePayForMeRequestEmail,
  generatePayForMeRequestText,
} from '@/lib/email-templates/pay-for-me-request';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/zeptomail';
import {
  getCreditedAmountPaid,
  getImmediateEmailAmountDue,
} from './invoice-credit';
import type {
  ImmediateEmailSendInput,
  ImmediateOrderNotificationContext,
} from './notification-context';

export async function sendImmediateOrderConfirmationEmail(
  ctx: ImmediateOrderNotificationContext,
  artifacts: ImmediateEmailSendInput
): Promise<void> {
  const creditedPaid = getCreditedAmountPaid(
    ctx.order,
    ctx.savingsAmountUsed,
    ctx.walletAmountUsed
  );
  const emailAmountDue = getImmediateEmailAmountDue(
    ctx.orderTotal,
    creditedPaid
  );
  const emailVirtualAccount = artifacts.invoiceVirtualAccount
    ? {
        accountName: artifacts.invoiceVirtualAccount.account_name,
        accountNumber: artifacts.invoiceVirtualAccount.account_number,
        bankName: artifacts.invoiceVirtualAccount.bank_name,
      }
    : undefined;
  const emailBalanceDueInstructions =
    ctx.effectivePaymentMethod === 'invoice' &&
    ctx.immediateEmail.documentKind === 'confirmation' &&
    !ctx.immediateEmail.isPaidForEmail &&
    emailAmountDue > 0;
  const effectiveEmailData =
    ctx.effectivePaymentMethod === 'payforme' && ctx.payForMeLinkUrl
      ? { ...ctx.emailData, paymentLink: ctx.payForMeLinkUrl }
      : ctx.emailData;
  const htmlContent = generateOrderConfirmationEmail({
    ...effectiveEmailData,
    documentKind: ctx.immediateEmail.documentKind,
    amountDue: emailAmountDue,
    virtualAccount: emailVirtualAccount,
    balanceDueInstructions: emailBalanceDueInstructions,
  });
  const textContent = generateOrderConfirmationText({
    ...effectiveEmailData,
    documentKind: ctx.immediateEmail.documentKind,
    amountDue: emailAmountDue,
    virtualAccount: emailVirtualAccount,
    balanceDueInstructions: emailBalanceDueInstructions,
  });
  const emailResult = await sendEmail({
    to: ctx.customerEmail,
    toName: ctx.customerName,
    // Derived from the payment/paid classification (same rule as the
    // body and the Peppol type code, which share isPaidForEmail): the
    // attachment block above may fail, leaving the emailed type code
    // undefined, and the subject must not flip to commercial on that
    // failure.
    subject: ctx.immediateEmail.subject,
    htmlContent,
    textContent,
    replyTo: ctx.replyToEmail,
    emailType: 'orders',
    fromName: ctx.senderName,
    attachments: artifacts.attachments,
    auditContext: {
      merchantId: ctx.merchantId,
      orderId: ctx.order.id,
      customerId: ctx.customerId,
      metadata: {
        trigger: 'order_create_immediate_confirmation',
        paymentMethod: ctx.effectivePaymentMethod,
      },
    },
  });

  if (!emailResult.success) {
    logger.error({
      message: 'Failed to send order confirmation email',
      orderId: ctx.order.id,
      paymentMethod: ctx.effectivePaymentMethod,
      emailError: emailResult.error,
      emailErrorCode: emailResult.errorCode,
      emailErrorDetails: emailResult.errorDetails,
    });
    // Reject so the caller completes the claim as failed (retryable):
    // resolving here would mark the notification sent and permanently
    // suppress the confirmation/proforma email on replay.
    throw new Error('ORDER_CONFIRMATION_EMAIL_FAILED');
  }
  logger.info({
    message: 'Order confirmation email sent',
    orderId: ctx.order.id,
    paymentMethod: ctx.effectivePaymentMethod,
    messageId: emailResult.messageId,
  });

  // Optional friend email for Pay for Me: best-effort PII-safe invite with the
  // shareable link (never blocks or fails the requester's confirmation claim).
  const payerEmail = ctx.payForMePayerEmail?.trim().toLowerCase();
  if (
    ctx.effectivePaymentMethod === 'payforme' &&
    ctx.payForMeLinkUrl &&
    payerEmail &&
    payerEmail !== ctx.customerEmail.trim().toLowerCase() &&
    emailAmountDue > 0
  ) {
    try {
      const expiresAtLabel = ctx.payForMeExpiresAt
        ? new Date(ctx.payForMeExpiresAt).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        : undefined;
      const amountFormatted = formatCurrencyForCode(
        emailAmountDue,
        undefined,
        undefined,
        ctx.orderCurrency
      );
      const payerEmailData = {
        requesterName: ctx.customerName,
        payerName: ctx.payForMePayerName,
        note: ctx.payForMeNote,
        orderNumber: ctx.orderNum,
        amountFormatted,
        storeName: ctx.merchant.business_name,
        payForMeLinkUrl: ctx.payForMeLinkUrl,
        expiresAtLabel,
        items: ctx.emailData.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          priceFormatted: formatCurrencyForCode(
            item.price * item.quantity,
            undefined,
            undefined,
            ctx.orderCurrency
          ),
        })),
      };
      const requesterDisplay = formatPayForMeRequesterDisplayName(
        ctx.customerName
      );
      const payerResult = await sendEmail({
        to: payerEmail,
        toName: ctx.payForMePayerName ?? undefined,
        subject: `${requesterDisplay} wants you to pay for their order on ${ctx.merchant.business_name}`,
        htmlContent: generatePayForMeRequestEmail(payerEmailData),
        textContent: generatePayForMeRequestText(payerEmailData),
        replyTo: ctx.replyToEmail,
        emailType: 'orders',
        fromName: ctx.senderName,
        auditContext: {
          merchantId: ctx.merchantId,
          orderId: ctx.order.id,
          metadata: {
            trigger: 'pay_for_me_payer_invite',
            paymentMethod: ctx.effectivePaymentMethod,
          },
        },
      });
      if (!payerResult.success) {
        logger.warn({
          message: 'Optional Pay for Me payer invite email failed',
          orderId: ctx.order.id,
          emailError: payerResult.error,
        });
      }
    } catch (payerEmailError) {
      logger.warn({
        message: 'Unexpected error sending optional Pay for Me payer email',
        orderId: ctx.order.id,
        error:
          payerEmailError instanceof Error
            ? payerEmailError.message
            : payerEmailError,
      });
    }
  }
}
