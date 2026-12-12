import 'server-only';
import { createHmac } from 'node:crypto';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { createChatCustomerLinkVerifier } from './chat-customer-link-token';
import { normalizeHttpsOrigin } from './commerce-context-bindings';
import {
  type Binding,
  matchesConversation,
  type Snapshot,
} from './continuity-conversation';
import { keyFor } from './continuity-key';
import { pilotAllows } from './continuity-pilot-allows';
import { readCustomerLinkToken } from './merchant-inbox-customer-link';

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
