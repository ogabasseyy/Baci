import 'server-only';
import { createHmac } from 'node:crypto';
import { createAnonClient } from '@/lib/supabase/anon';
import type {
  MerchantInboxConversation,
  MerchantInboxMessage,
} from '@/schemas/merchant-inbox';
import { CHAT_EVENT_SECRET_PATTERN } from './chat-event-intake';

export const isDirectThread = (id: number) => id >= 4_000_000_000_000;
export function directConfigured() {
  return CHAT_EVENT_SECRET_PATTERN.test(
    process.env.EKAETTE_CHAT_EVENT_RPC_SECRET?.trim() ?? ''
  );
}
type Result = {
  conversations?: MerchantInboxConversation[];
  conversation?: MerchantInboxConversation;
  messages?: MerchantInboxMessage[];
  message?: MerchantInboxMessage;
  count?: number;
  fresh?: boolean;
  closed?: boolean;
  stale?: boolean;
  customerWatermark?: number;
  missing?: boolean;
};
type Operation =
  | 'start'
  | 'send'
  | 'poll'
  | 'list'
  | 'count'
  | 'read'
  | 'thread'
  | 'reply'
  | 'resolve';
// Only server-selected operations reach this signer. Never pass through request objects.
export async function directInbox(
  merchant: string,
  input: { op: Operation; [key: string]: unknown }
): Promise<Result | null> {
  if (!directConfigured()) return null;
  const issued = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify(input);
  const proof = createHmac(
    'sha256',
    process.env.EKAETTE_CHAT_EVENT_RPC_SECRET?.trim() ?? ''
  )
    .update(
      ['direct-inbox:v1', issued, merchant.toLowerCase(), payload].join('|')
    )
    .digest('hex');
  try {
    const { data, error } = await createAnonClient().rpc('direct_chat_inbox', {
      p_merchant: merchant,
      p_payload: payload,
      p_issued: issued,
      p_proof: proof,
    });
    return error ? null : data;
  } catch {
    return null;
  }
}
