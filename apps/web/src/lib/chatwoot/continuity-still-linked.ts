import 'server-only';
import { createChatCustomerLinkVerifier } from './chat-customer-link-token';
import {
  type Binding,
  matchesConversation,
  type Snapshot,
} from './continuity-conversation';
import { pilotAllows } from './continuity-pilot-allows';
import { readCustomerLinkToken } from './merchant-inbox-customer-link';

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
