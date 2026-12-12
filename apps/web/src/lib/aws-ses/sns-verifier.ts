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
    const fetcher =
      options?.fetchCertImpl ??
      ((url: string) =>
        fetch(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        }));
    const certResponse = await fetcher(message.SigningCertURL);
    if (!certResponse.ok) {
      throw new Error(
        `SNS signing certificate returned HTTP ${certResponse.status}`
      );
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
