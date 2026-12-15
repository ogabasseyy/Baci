import 'server-only';

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { createClient } from '@/lib/supabase/server';
import { getPilotGiftCardOffer } from './get-pilot-gift-card-offer';
import { getGiftCardPreviewCatalog } from './preview-catalog';
import { getGiftCardQuote } from './quote';

const debitDomain = 'baci:gift-card-wallet:v1\n';
const retailDisplayDomain = 'baci:gift-card-retail-display:v1\n';
const inputSchema = z.object({
  cardId: z.string().regex(/^\d{1,16}$/),
});
const proofSchema = z.object({
  payload: z.string().min(1).max(1024),
  signature: z.string().regex(/^[0-9a-f]{64}$/),
});

// A fixed order ID is supplied by server-side pilot config only.
export async function issueAuthenticatedGiftCardQuote(
  input: unknown,
  orderId?: string,
  retail = false
) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Sign in to use your wallet.');

  const { cardId } = inputSchema.parse(input);
  // Quotes are for Ogabassey wallets only. The signed merchant ID is checked
  // again against wallet ownership in the database.
  const merchant = await getRequestScopedMerchant('ogabassey');
  const card = getGiftCardPreviewCatalog().find((item) => item.id === cardId);
  const signingKey = process.env.GIFT_CARD_WALLET_QUOTE_HMAC;
  const rateKey = process.env.JUICYWAY_EXCHANGE_RATE_READ_KEY?.trim();
  const markupRaw = process.env.OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS;
  const markup = Number(markupRaw);
  if (
    merchant?.slug === 'ogabassey' &&
    card &&
    orderId !== undefined &&
    card.usdCents !== getPilotGiftCardOffer(cardId)?.usdCents
  ) {
    console.warn(
      '[gift-card-wallet] Pilot supplier price does not match the catalog'
    );
    throw new Error('Gift card pricing is temporarily unavailable');
  }
  if (
    merchant?.slug !== 'ogabassey' ||
    !card ||
    !signingKey ||
    signingKey.length < 32 ||
    !rateKey ||
    !markupRaw?.trim() ||
    !Number.isSafeInteger(markup) ||
    markup < 0
  ) {
    throw new Error('Gift card pricing is temporarily unavailable');
  }

  const totalKobo = await getGiftCardQuote(card.usdCents, markup, rateKey);
  if (totalKobo > 9_999_999_999)
    throw new Error('Gift card pricing is temporarily unavailable');

  const quote = {
    id: orderId === undefined ? randomUUID() : z.uuid().parse(orderId),
    merchantId: merchant.id,
    userId: data.user.id,
    cardId,
    totalKobo,
    ...(retail && {
      checkoutScope: 'retail',
      supplierUsdCents: card.usdCents,
    }),
    // Leave five seconds of headroom under PostgreSQL’s 60-second limit.
    expiresAt: Date.now() + 55_000,
  };
  const payload = JSON.stringify(quote);
  const signature = createHmac('sha256', signingKey)
    .update((retail ? retailDisplayDomain : debitDomain) + payload)
    .digest('hex');

  return {
    totalKobo,
    expiresAt: quote.expiresAt,
    proof: { payload, signature },
  };
}

export function verifyRetailWalletQuote(input: unknown) {
  const proof = proofSchema.safeParse(input);
  const key = process.env.GIFT_CARD_WALLET_QUOTE_HMAC;
  if (!proof.success || !key || key.length < 32) return null;
  const { payload, signature } = proof.data;
  const expected = createHmac('sha256', key)
    .update(retailDisplayDomain + payload)
    .digest();
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) return null;

  const quote = z
    .object({
      id: z.uuid(),
      userId: z.uuid(),
      cardId: z.string().regex(/^\d{1,16}$/),
      checkoutScope: z.literal('retail'),
      supplierUsdCents: z.number().int().min(1).max(1_000_000),
      totalKobo: z.number().int().min(1).max(9_999_999_999),
      expiresAt: z.number().int(),
    })
    .safeParse(JSON.parse(payload));
  return quote.success ? { ...quote.data, proof: proof.data } : null;
}

export async function confirmAuthenticatedGiftCardQuote(
  input: unknown,
  retail = false
) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Sign in to use your wallet.');

  const proof = proofSchema.parse(input);
  let signature = proof.signature;
  if (retail) {
    const quote = verifyRetailWalletQuote(proof);
    const key = process.env.GIFT_CARD_WALLET_QUOTE_HMAC;
    if (!quote || quote.userId !== data.user.id || !key) {
      throw new Error('Please request a fresh price before confirming.');
    }
    // Only send a debit signature from the server after the retail caller
    // has checked the displayed quote against a fresh supplier and FX price.
    signature = createHmac('sha256', key)
      .update(debitDomain + proof.payload)
      .digest('hex');
  }
  // The migration is append-only. Regenerate Supabase types after schema rollout.
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    name: 'confirm_gift_card_wallet_quote',
    args: { p_payload: string; p_signature: string }
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  const result = await rpc('confirm_gift_card_wallet_quote', {
    p_payload: proof.payload,
    p_signature: signature,
  });
  if (result.error) {
    const rpcError = z
      .object({ code: z.string(), message: z.string() })
      .safeParse(result.error);
    if (rpcError.success) {
      const { code, message } = rpcError.data;
      if (code === '22023' && message === 'expired_gift_card_quote') {
        throw new Error('The price expired. Get a fresh quote.');
      }
      if (code === 'P0001' && message === 'insufficient_wallet_balance') {
        throw new Error('Your wallet balance is too low for this gift card.');
      }
    }
    throw new Error('Gift card payment could not be confirmed');
  }
  return z
    .array(z.object({ order_id: z.uuid(), order_status: z.string() }))
    .length(1)
    .parse(result.data)[0];
}
