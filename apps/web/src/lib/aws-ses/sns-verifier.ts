import crypto from 'node:crypto';
import { z } from 'zod';

export const snsEnvelopeSchema = z
  .object({
    Type: z.enum([
      'Notification',
      'SubscriptionConfirmation',
      'UnsubscribeConfirmation',
    ]),
    MessageId: z.string().min(1),
    TopicArn: z.string().min(1),
    Message: z.string(),
    Timestamp: z.string().min(1),
    SignatureVersion: z.literal('2'),
    Signature: z.string().min(1),
    SigningCertURL: z.string().url(),
    Subject: z.string().optional(),
    SubscribeURL: z.string().url().optional(),
    Token: z.string().optional(),
  })
  .passthrough();

export type SnsEnvelope = z.infer<typeof snsEnvelopeSchema>;

const SNS_CERT_HOST_REGEX = /^sns\.[a-z0-9-]+\.amazonaws\.com$/;
const certCache = new Map<string, string>();

export function isValidSnsCertUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      SNS_CERT_HOST_REGEX.test(parsed.hostname.toLowerCase()) &&
      parsed.pathname.endsWith('.pem')
    );
  } catch {
    return false;
  }
}

export function isValidSnsSubscribeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      SNS_CERT_HOST_REGEX.test(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function buildSnsSigningString(message: SnsEnvelope): string {
  const fields: [string, string | undefined][] =
    message.Type === 'Notification'
      ? [
          ['Message', message.Message],
          ['MessageId', message.MessageId],
          ['Subject', message.Subject],
          ['Timestamp', message.Timestamp],
          ['TopicArn', message.TopicArn],
          ['Type', message.Type],
        ]
      : [
          ['Message', message.Message],
          ['MessageId', message.MessageId],
          ['SubscribeURL', message.SubscribeURL],
          ['Timestamp', message.Timestamp],
          ['Token', message.Token],
          ['TopicArn', message.TopicArn],
          ['Type', message.Type],
        ];

  return fields
    .filter(([, value]) => typeof value === 'string')
    .map(([key, value]) => `${key}\n${value}\n`)
    .join('');
}

export async function verifySnsMessageSignature(
  message: SnsEnvelope,
  options?: {
    fetchCertImpl?: (url: string) => Promise<Response>;
  }
): Promise<boolean> {
  if (!isValidSnsCertUrl(message.SigningCertURL)) {
    return false;
  }

  let certPem = certCache.get(message.SigningCertURL);
  if (!certPem) {
    const fetcher = options?.fetchCertImpl ?? ((url: string) => fetch(url));
    const certResponse = await fetcher(message.SigningCertURL);
    if (!certResponse.ok) {
      return false;
    }
    certPem = await certResponse.text();
    if (!certPem.includes('BEGIN ')) {
      return false;
    }
    certCache.set(message.SigningCertURL, certPem);
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(buildSnsSigningString(message), 'utf8');
  verifier.end();

  try {
    return verifier.verify(certPem, message.Signature, 'base64');
  } catch {
    return false;
  }
}

export type ParsedSesNotification =
  | {
      eventType: 'Bounce';
      messageId: string;
      merchantIdTag?: string;
      isPermanent: boolean;
      recipients: string[];
    }
  | {
      eventType: 'Complaint';
      messageId: string;
      merchantIdTag?: string;
      recipients: string[];
    }
  | {
      eventType: 'Delivery';
      messageId: string;
      merchantIdTag?: string;
      recipients: string[];
    };

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const sesEventSchema = z.object({
  eventType: z.string().optional(),
  notificationType: z.string().optional(),
  mail: z.object({
    messageId: z.string().min(1),
    tags: z.record(z.string(), z.array(z.string())).optional(),
  }),
  bounce: z
    .object({
      bounceType: z.string().optional(),
      bouncedRecipients: z
        .array(z.object({ emailAddress: z.string().email() }))
        .optional(),
    })
    .optional(),
  complaint: z
    .object({
      complainedRecipients: z
        .array(z.object({ emailAddress: z.string().email() }))
        .optional(),
    })
    .optional(),
  delivery: z
    .object({
      recipients: z.array(z.string().email()).optional(),
    })
    .optional(),
});

export function parseSesNotificationPayload(
  messageText: string
): ParsedSesNotification | null {
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(messageText);
  } catch {
    return null;
  }

  const parsed = sesEventSchema.safeParse(rawJson);
  if (!parsed.success) {
    return null;
  }

  const kind = parsed.data.eventType ?? parsed.data.notificationType;
  const messageId = parsed.data.mail.messageId;
  const rawMerchantTag = parsed.data.mail.tags?.merchant_id?.[0]?.trim();
  const merchantIdTag =
    rawMerchantTag && UUID_REGEX.test(rawMerchantTag)
      ? rawMerchantTag
      : undefined;

  if (kind === 'Bounce' && parsed.data.bounce) {
    return {
      eventType: 'Bounce',
      messageId,
      ...(merchantIdTag ? { merchantIdTag } : {}),
      isPermanent: parsed.data.bounce.bounceType === 'Permanent',
      recipients: (parsed.data.bounce.bouncedRecipients ?? []).map((r) =>
        r.emailAddress.trim().toLowerCase()
      ),
    };
  }

  if (kind === 'Complaint' && parsed.data.complaint) {
    return {
      eventType: 'Complaint',
      messageId,
      ...(merchantIdTag ? { merchantIdTag } : {}),
      recipients: (parsed.data.complaint.complainedRecipients ?? []).map((r) =>
        r.emailAddress.trim().toLowerCase()
      ),
    };
  }

  if (kind === 'Delivery' && parsed.data.delivery) {
    return {
      eventType: 'Delivery',
      messageId,
      ...(merchantIdTag ? { merchantIdTag } : {}),
      recipients: (parsed.data.delivery.recipients ?? []).map((email) =>
        email.trim().toLowerCase()
      ),
    };
  }

  return null;
}
