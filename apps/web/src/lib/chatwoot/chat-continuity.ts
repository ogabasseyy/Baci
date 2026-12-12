import 'server-only';
import { createHmac } from 'node:crypto';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { createChatCustomerLinkVerifier } from './chat-customer-link-token';
import { normalizeHttpsOrigin } from './commerce-context-bindings';
import { readCustomerLinkToken } from './merchant-inbox-customer-link';

type Binding = { merchantId: string; accountId: number; inboxId: number };
type Snapshot = {
  id?: number;
  account_id?: number;
  inbox_id?: number;
  status: string;
  custom_attributes?: unknown;
};

function keyFor(store: string): string | null {
  try {
    const keys: unknown = JSON.parse(
      process.env.EKAETTE_CONTINUITY_KEYS || '{}'
    );
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
    const key = (keys as Record<string, unknown>)[store];
    return typeof key === 'string' && /^[!-~]{32,256}$/.test(key) ? key : null;
  } catch {
    return null;
  }
}
function pilotAllows(store: string, subject: string) {
  const raw = process.env.EKAETTE_CONTINUITY_PILOTS;
  if (raw === undefined) return true;
  try {
    const pilot = JSON.parse(raw)?.[store];
    return (
      pilot?.subject === subject &&
      Number.isSafeInteger(pilot.expires) &&
      pilot.expires > Date.now() / 1000
    );
  } catch {
    return false;
  }
}

export function continuityEnabled(store: string) {
  return Boolean(
    keyFor(store) && normalizeHttpsOrigin(process.env.EKAETTE_CONTINUITY_ORIGIN)
  );
}

/**
 * A temporary, operator-attested pairing for an email-only shopper. Issue only
 * after independent proof in the signed-in browser and from the inbound line.
 * The proof stays on the server. Never fall back to a checkout phone.
 */
export function pairedPilotSubject(
  store: string,
  user: {
    id: string;
    email_confirmed_at?: string | null;
    phone_confirmed_at?: string | null;
  },
  customerId: string
) {
  const key = keyFor(store);
  if (
    !key ||
    !user.email_confirmed_at ||
    user.phone_confirmed_at ||
    !user.id ||
    !customerId
  )
    return;
  try {
    const { subject, expires, proof } = JSON.parse(
      process.env.EKAETTE_CONTINUITY_PILOTS || '{}'
    )[store];
    if (
      typeof subject !== 'string' ||
      !/^[a-f0-9]{64}$/.test(subject) ||
      !pilotAllows(store, subject) ||
      expires > Date.now() / 1000 + 3600
    )
      return;
    const expected = createHmac('sha256', key)
      .update(
        JSON.stringify([
          'paired:v1',
          store,
          user.id,
          customerId,
          subject,
          expires,
        ])
      )
      .digest('hex');
    return proof === expected ? subject : undefined;
  } catch {
    return;
  }
}

/** Only called with the server authenticated user. Never use profile or contact attributes. */
export function continuitySubject(
  store: string,
  user: { phone?: string; phone_confirmed_at?: string | null }
) {
  const key = keyFor(store);
  if (
    !key ||
    !user.phone_confirmed_at ||
    !user.phone ||
    !/^\+?[1-9]\d{7,14}$/.test(user.phone)
  )
    return;
  const phone = `+${user.phone.replace(/^\+/, '')}`;
  const subject = createHmac('sha256', key)
    .update(`customer:v1:${store}:${phone}`)
    .digest('hex');
  return pilotAllows(store, subject) ? subject : undefined;
}

function matchesConversation(
  binding: Binding,
  snapshot: Snapshot | null,
  conversationId: number
) {
  return (
    snapshot?.id === conversationId &&
    snapshot.inbox_id === binding.inboxId &&
    (snapshot.account_id === undefined ||
      snapshot.account_id === binding.accountId) &&
    snapshot.status === 'pending'
  );
}

export async function websiteContext(
  binding: Binding,
  snapshot: Snapshot | null,
  conversationId: number,
  messageId: number,
  question: string
) {
  const store = binding.merchantId;
  const key = keyFor(store);
  const origin = normalizeHttpsOrigin(process.env.EKAETTE_CONTINUITY_ORIGIN);
  const token = readCustomerLinkToken(snapshot);
  if (
    !key ||
    !origin ||
    !token ||
    !matchesConversation(binding, snapshot, conversationId) ||
    classifyOgabasseyChatTurn({ role: 'user', content: question })
      .currentPersonal
  )
    return null;
  try {
    const verify = await createChatCustomerLinkVerifier(store);
    const identity = await verify?.(token);
    const subject = identity?.continuitySubject;
    if (!subject || !pilotAllows(store, subject)) return null;
    const text =
      /@|https?:|\b(?:pin|otp|cvv|password|passcode|address|account number|verification code)\b|\d{6,}/i.test(
        question
      )
        ? ''
        : question.slice(0, 600);
    const body = JSON.stringify({
      store,
      subject,
      event: `${binding.accountId}:${conversationId}:${messageId}`,
      timestamp: Math.floor(Date.now() / 1000),
      text,
    });
    const response = await fetch(`${origin}/api/v1/at/continuity`, {
      method: 'POST',
      body,
      redirect: 'error',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        'x-continuity-signature': createHmac('sha256', key)
          .update(body)
          .digest('hex'),
      },
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) return null;
    const { context } = await response.json();
    if (typeof context !== 'string' || !context.trim() || context.length > 600)
      return null;
    return { context, subject, customerId: identity.customerId };
  } catch {
    return null;
  }
}

export async function stillLinked(
  binding: Binding,
  snapshot: Snapshot | null,
  conversationId: number,
  previous: { subject: string; customerId: string }
) {
  if (!matchesConversation(binding, snapshot, conversationId)) return false;
  const token = readCustomerLinkToken(snapshot);
  if (!token || !pilotAllows(binding.merchantId, previous.subject))
    return false;
  const verify = await createChatCustomerLinkVerifier(binding.merchantId);
  const current = await verify?.(token);
  return (
    current?.customerId === previous.customerId &&
    current?.continuitySubject === previous.subject
  );
}
