import { isValidEmail } from '@/lib/zeptomail-email-address';
import { runZeptoMailTransport } from '@/lib/zeptomail-retry';

export interface ReminderEmailParams {
  to: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  replyTo?: string;
  fromName?: string;
  clientReference?: string;
  beforeTransportDispatch?: () => Promise<void>;
}

export interface ReminderEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
  errorCode?: string;
  deliveryOutcome?: 'unknown';
}

function resolveOrdersPlatformSender(fromName?: string) {
  const rawDomain = process.env.ZEPTOMAIL_FROM_DOMAIN?.trim() || 'usebaci.com';
  return {
    address: `orders@${rawDomain}`,
    name: fromName?.trim() || 'Baci Orders',
    usedMerchantDomain: false,
  };
}

function getRequiredZeptoMailToken(): string {
  const token = process.env.ZEPTOMAIL_TOKEN?.trim();
  if (!token) {
    throw new Error('ZEPTOMAIL_TOKEN environment variable is not configured');
  }
  return token;
}

export async function sendMerchantAgentReminderEmail(
  params: ReminderEmailParams
): Promise<ReminderEmailResult> {
  const recipientEmail = params.to.trim();
  if (!recipientEmail || !isValidEmail(recipientEmail)) {
    return {
      success: false,
      error: recipientEmail
        ? `Invalid email address: ${recipientEmail}`
        : 'Invalid email address',
    };
  }
  const replyTo = params.replyTo?.trim();
  if (replyTo && !isValidEmail(replyTo)) {
    return {
      success: false,
      error: `Invalid reply-to email address: ${replyTo}`,
    };
  }

  const sender = resolveOrdersPlatformSender(params.fromName);
  const outcome = await runZeptoMailTransport({
    sender,
    maxAttemptsPerSender: 1,
    content: {
      recipientEmail,
      recipientName: params.toName,
      subject: params.subject,
      htmlContent: params.htmlContent,
      textContent: params.textContent,
      replyTo,
      clientReference: params.clientReference,
    },
    beforeTransportDispatch: params.beforeTransportDispatch,
    resolvePlatformSender: () => sender,
    resolveToken: getRequiredZeptoMailToken,
    onAccepted: async () => undefined,
  });

  if ('ok' in outcome) {
    return {
      success: true,
      messageId: outcome.ok.messageId,
    };
  }

  return {
    success: false,
    ...(outcome.deliveryOutcomeUnknown
      ? { deliveryOutcome: 'unknown' as const }
      : {}),
    error: outcome.failed.message || 'Unknown error',
    errorCode: outcome.failed.code,
  };
}
