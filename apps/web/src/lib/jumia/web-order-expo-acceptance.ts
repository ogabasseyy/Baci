import 'server-only';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import {
  MAX_JUMIA_EXPO_RECIPIENTS,
  projectJumiaExpoTickets,
} from './web-order-expo-ticket-projection';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

type NotificationWork = Readonly<{
  claim: Readonly<z.infer<typeof claimShape>>;
  recipients: readonly Readonly<{
    merchantId: string;
    registrationId: string;
    token: string;
    appType: string;
    active: boolean;
  }>[];
  message: Readonly<z.infer<typeof messageShape>>;
}>;

const HELD = Object.freeze({ kind: 'held' } as const);
const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const MAX_MESSAGE_BYTES = 4096;
const MAX_POST_BYTES = 64 * 1024;
const MAX_CLAIM_MS = 5 * 60_000;
const MAX_ATTEMPT_MS = 15_000;

const id = z.custom<string>(isJumiaOrderUuid);
const storageKey = z.custom<string>(isBoundedJumiaStorageKey);
const claimShape = z.object({
  environment: z.enum(['staging', 'production']),
  merchantId: id,
  shopId: storageKey,
  marketplaceKey: storageKey,
  leaseId: id,
  jumiaOrderId: storageKey,
  canonicalId: id,
  attemptId: id,
  expiresAt: z.int(),
});
const recipientShape = z.object({
  merchantId: id,
  registrationId: id,
  token: z.string().max(256),
  appType: z.literal('admin'),
  active: z.literal(true),
});
function text(limit: number) {
  return z
    .string()
    .min(1)
    .max(limit)
    .refine(
      (value) =>
        value.trim().length > 0 &&
        !value.includes('\0') &&
        Buffer.byteLength(value) <= limit &&
        Buffer.from(value).toString() === value
    );
}
const messageShape = z.object({
  title: text(256),
  body: text(3000),
  orderNumber: storageKey,
  amount: z.number().nonnegative(),
  currency: z
    .string()
    .length(3)
    .regex(/^[A-Z]{3}$/),
});
type ExpoAcceptance =
  | typeof HELD
  | (NonNullable<ReturnType<typeof projectJumiaExpoTickets>> &
      Readonly<{
        claim: NotificationWork['claim'];
        payloadSha256: string;
      }>);

type Prepared = Readonly<{
  frame: Readonly<{
    claim: NotificationWork['claim'];
    payloadSha256: string;
    recipients: readonly Readonly<{ id: string; tokenSha256: string }>[];
  }>;
  sendOnce: (
    signal: AbortSignal,
    accessToken?: string
  ) => Promise<ExpoAcceptance>;
}>;

/** Only the future trusted scheduler prepares this with a single committed
 * claim and its complete same-project admin recipient snapshot. No store,
 * credential loader, client route, receipt polling, or durable confirmation. */
export function prepareJumiaWebOrderExpoAcceptance(
  work: NotificationWork,
  claimSignal: AbortSignal
): Prepared | null {
  try {
    const now = createJumiaDeadlineClock();
    const prepared = projectExpoWork(work);
    const budget = prepared ? prepared.claim.expiresAt - now() : 0;
    if (
      !prepared ||
      claimSignal.aborted ||
      budget <= 0 ||
      budget > MAX_CLAIM_MS
    )
      return null;

    let used = false;
    return Object.freeze({
      frame: Object.freeze({
        claim: prepared.claim,
        payloadSha256: prepared.payloadSha256,
        recipients: prepared.recipients,
      }),
      async sendOnce(
        sendSignal: AbortSignal,
        accessToken?: string
      ): Promise<ExpoAcceptance> {
        // Consumed even if cancelled or unacknowledged; never refresh/retry.
        if (used) return HELD;
        used = true;
        const start = now();
        const expiresAt = Math.min(
          prepared.claim.expiresAt,
          start + MAX_ATTEMPT_MS
        );
        if (claimSignal.aborted || sendSignal.aborted || expiresAt <= start)
          return HELD;
        const signal = AbortSignal.any([
          claimSignal,
          sendSignal,
          AbortSignal.timeout(Math.ceil(expiresAt - start)),
        ]);
        const remaining = () =>
          signal.aborted ? 0 : Math.max(0, expiresAt - now());
        try {
          if (!remaining()) return HELD;
          const response = await sendJumiaSingleHttpsAttempt(EXPO_SEND_URL, {
            method: 'POST',
            redirect: 'error',
            cache: 'no-store',
            signal,
            headers: {
              accept: 'application/json',
              'content-type': 'application/json',
              ...(accessToken
                ? { authorization: `Bearer ${accessToken}` }
                : {}),
            },
            body: prepared.payload,
          });
          if (!remaining() || !isCompleteResponseCandidate(response)) {
            discardJumiaPreflightBody(response.body);
            return HELD;
          }
          const raw = await readBoundedJumiaPreflightText(
            response,
            signal,
            remaining
          );
          if (raw.kind !== 'read' || !remaining()) return HELD;
          const length = response.headers.get('content-length');
          if (length !== null && Number(length) !== Buffer.byteLength(raw.text))
            return HELD;
          const decoded = parseBoundedUniqueJumiaJson(raw.text);
          if (!decoded || !remaining()) return HELD;
          const projection = projectJumiaExpoTickets(decoded.body, prepared);
          if (!projection || !remaining()) return HELD;
          if (
            accessToken &&
            projection.kind !== 'expo-no-reachable-devices' &&
            projection.tickets.some(({ ticketId }) =>
              ticketId.includes(accessToken)
            )
          )
            return HELD;
          return Object.freeze({
            ...projection,
            claim: prepared.claim,
            payloadSha256: prepared.payloadSha256,
          });
        } catch {
          // An error is not evidence of non-delivery, and raw replies may
          // contain recipient tokens. Neither the error nor reply escapes.
          return HELD;
        }
      },
    });
  } catch {
    return null;
  }
}

function isCompleteResponseCandidate(response: Response) {
  const encoding = response.headers.get('content-encoding');
  const length = response.headers.get('content-length');
  return (
    response.status === 200 &&
    !response.redirected &&
    response.url === EXPO_SEND_URL &&
    !response.headers.has('content-range') &&
    (encoding === null || encoding.toLowerCase() === 'identity') &&
    (length === null || /^\d+$/.test(length)) &&
    response.headers
      .get('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase() === 'application/json'
  );
}

function projectExpoWork(work: NotificationWork) {
  const { recipients } = work;
  if (
    !Array.isArray(recipients) ||
    recipients.length < 1 ||
    recipients.length > MAX_JUMIA_EXPO_RECIPIENTS
  )
    return null;
  const claim = claimShape.safeParse(work.claim);
  const message = messageShape.safeParse(work.message);
  if (!claim.success || !message.success) return null;
  const { title, body, orderNumber, amount, currency } = message.data;
  const registrations = new Set<string>();
  const devices = new Set<string>();
  const messages: string[] = [];
  const snapshot: Readonly<{ id: string; tokenSha256: string }>[] = [];
  for (const recipient of recipients) {
    const parsed = recipientShape.safeParse(recipient);
    if (!parsed.success) return null;
    const { merchantId, registrationId, token } = parsed.data;
    const device = /^(?:Expo|Exponent)PushToken\[([A-Za-z0-9_-]+)\]$/.exec(
      token
    )?.[1];
    if (
      !device ||
      token.trim() !== token ||
      merchantId !== claim.data.merchantId ||
      registrations.has(registrationId) ||
      devices.has(device)
    )
      return null;
    const bytes = JSON.stringify({
      to: token,
      title,
      body,
      data: {
        type: 'jumia_order',
        jumia_order_number: orderNumber,
        amount,
        currency,
      },
      sound: 'default',
      channelId: 'orders',
      priority: 'high',
    });
    if (Buffer.byteLength(bytes) > MAX_MESSAGE_BYTES) return null;
    registrations.add(registrationId);
    devices.add(device);
    snapshot.push(
      Object.freeze({
        id: registrationId,
        tokenSha256: createHash('sha256').update(token).digest('hex'),
      })
    );
    messages.push(bytes);
  }
  const payload =
    messages.length === 1 ? messages[0] : `[${messages.join(',')}]`;
  if (!payload || Buffer.byteLength(payload) > MAX_POST_BYTES) return null;
  return {
    claim: Object.freeze(claim.data),
    registrations: Object.freeze([...registrations]),
    recipients: Object.freeze(snapshot),
    devices: Object.freeze([...devices]),
    payload,
    payloadSha256: createHash('sha256').update(payload).digest('hex'),
  };
}
