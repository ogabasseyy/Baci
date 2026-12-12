import crypto from 'node:crypto';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { createAgenticScopedSupabaseClient } from '@/lib/agentic/scoped-supabase';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

const MAX_CLIENT_IP_LENGTH = 64;
const MAX_PRODUCT_NAME_LENGTH = 200;
const MAX_RESPONSE_LENGTH = 1000;
const MAX_USER_MESSAGE_LENGTH = 500;

type SantaInteractionType = 'chat' | 'wish_granted' | 'wish_denied';

function createSantaSessionId(clientIp: string): string {
  return crypto
    .createHash('sha256')
    .update(`santa:${clientIp}`)
    .digest('hex')
    .slice(0, 32);
}

function getRequestedPrice(message: string | undefined): number | null {
  const match = message?.match(/(\d[\d,]*)\s*(million|k|naira|₦)?/i);
  if (!match) return null;

  let amount = Number(match[1].replace(/,/g, ''));
  if (match[2]?.toLowerCase() === 'million') amount *= 1_000_000;
  if (match[2]?.toLowerCase() === 'k') amount *= 1_000;
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function getInteractionType(
  response: string,
  verifiedOffer: VerifiedOffer | undefined
): SantaInteractionType {
  if (verifiedOffer) return 'wish_granted';
  const denied =
    /budget.*below/i.test(response) ||
    /can(?:not|'t).*approve/i.test(response) ||
    /cannot.*grant/i.test(response) ||
    /workshop has costs/i.test(response) ||
    /save up/i.test(response) ||
    /payment plan/i.test(response);

  return denied ? 'wish_denied' : 'chat';
}

type VerifiedOffer = Pick<
  ChatSantaOffer,
  'catalogPrice' | 'grantedPrice' | 'name'
>;

/**
 * Records a bounded campaign event using a short-lived signed RLS client.
 * The migration binds merchant and session claims and only permits event types
 * produced here, so request headers cannot select a tenant or forge analytics.
 */
export async function logSantaInteraction({
  clientIp,
  customerEmail,
  response,
  tenant,
  userMessage,
  verifiedOffer,
}: {
  clientIp: string;
  customerEmail?: string | null;
  response: string;
  tenant: AgenticChatTenant;
  userMessage: string | undefined;
  verifiedOffer?: VerifiedOffer;
}): Promise<void> {
  const interactionType = getInteractionType(response, verifiedOffer);
  const requestedPrice = getRequestedPrice(userMessage);
  // Use the catalog price checked when the offer was issued. The shopper's
  // budget and later catalog changes do not affect the recorded discount.
  const discountPercentage = verifiedOffer
    ? Math.max(
        ((verifiedOffer.catalogPrice - verifiedOffer.grantedPrice) /
          verifiedOffer.catalogPrice) *
          100,
        0
      )
    : null;
  const sessionId = createSantaSessionId(clientIp);
  const supabase = createAgenticScopedSupabaseClient({
    merchantId: tenant.merchantId,
    merchantSlug: tenant.merchantSlug,
    sessionId,
  });

  const { error } = await supabase.from('santa_interactions').insert({
    approved_price: verifiedOffer?.grantedPrice ?? null,
    client_ip: clientIp.slice(0, MAX_CLIENT_IP_LENGTH),
    customer_email: customerEmail ?? null,
    discount_percentage: discountPercentage,
    interaction_type: interactionType,
    merchant_id: tenant.merchantId,
    product_name: verifiedOffer?.name.slice(0, MAX_PRODUCT_NAME_LENGTH) ?? null,
    requested_price: requestedPrice,
    santa_response: response.slice(0, MAX_RESPONSE_LENGTH),
    session_id: sessionId,
    user_message: userMessage?.slice(0, MAX_USER_MESSAGE_LENGTH) ?? null,
  });

  if (error) {
    throw new Error('Santa interaction could not be recorded');
  }
}
