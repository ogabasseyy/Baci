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
    SignatureVersion: z.enum(['1', '2']),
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

  const algorithm =
    message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1';
  const verifier = crypto.createVerify(algorithm);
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
      isPermanent: boolean;
      recipients: string[];
    }
  | {
      eventType: 'Complaint';
      messageId: string;
      recipients: string[];
    }
  | {
      eventType: 'Delivery';
      messageId: string;
      recipients: string[];
    };

const sesEventSchema = z.object({
  eventType: z.string().optional(),
  notificationType: z.string().optional(),
  mail: z.object({
    messageId: z.string().min(1),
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

  if (kind === 'Bounce' && parsed.data.bounce) {
    return {
      eventType: 'Bounce',
      messageId,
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
      recipients: (parsed.data.complaint.complainedRecipients ?? []).map((r) =>
        r.emailAddress.trim().toLowerCase()
      ),
    };
  }

  if (kind === 'Delivery' && parsed.data.delivery) {
    return {
      eventType: 'Delivery',
      messageId,
      recipients: (parsed.data.delivery.recipients ?? []).map((email) =>
        email.trim().toLowerCase()
      ),
    };
  }

  return null;
}
