import { z } from 'zod';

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
