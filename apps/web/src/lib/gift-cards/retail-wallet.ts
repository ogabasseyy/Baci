import 'server-only';

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { giftCardWebhookConfigSchema } from '@/schemas/gift-card-webhook-config';
import { petrockGiftCardCallbackContract } from '@/schemas/petrock-gift-card-callback';
import {
  confirmAuthenticatedGiftCardQuote,
  issueAuthenticatedGiftCardQuote,
  verifyRetailWalletQuote,
} from './authenticated-wallet';
import { findPetrockRetailProduct } from './petrock-retail-products';
import { readRetailPetrockOffer } from './pilot-petrock-offer';
import {
  getGiftCardPreviewCatalog,
  isGiftCardPreviewEnabled,
} from './preview-catalog';

export function getRetailWorkerConfig() {
  return giftCardWebhookConfigSchema.safeParse({
    databaseUrl: process.env.GIFT_CARD_WEBHOOK_DATABASE_URL,
    databaseCa: process.env.GIFT_CARD_WEBHOOK_DATABASE_CA,
    petrockUrl: process.env.PETROCK_API_BASE_URL,
    petrockToken: process.env.PETROCK_API_TOKEN,
    evidenceKey: process.env.GIFT_CARD_EVIDENCE_KEY_HEX,
  });
}

export function getRetailGiftCardFeedbackUrl() {
  const token = petrockGiftCardCallbackContract.token.safeParse(
    process.env.GIFT_CARD_PETROCK_CALLBACK_TOKEN
  );
  return token.success
    ? `https://ogabassey.com/api/webhooks/petrock/gift-card/${token.data}`
    : null;
}

export function isRetailWalletEnabled(productId: string) {
  const enabled = process.env.OGABASSEY_GIFT_CARD_WALLET_PRODUCTS?.split(
    ','
  ).some((id) => id.trim() === productId);
  return (
    !(
      process.env.NODE_ENV === 'development' &&
      process.env.OGABASSEY_GIFT_CARD_MOCK_CHECKOUT === 'true'
    ) &&
    enabled === true &&
    !!findPetrockRetailProduct(productId) &&
    isGiftCardPreviewEnabled('ogabassey') &&
    process.env.OGABASSEY_GIFT_CARD_WALLET_CHECKOUT === 'true' &&
    getRetailWorkerConfig().success &&
    !!process.env.ZEPTOMAIL_TOKEN?.trim() &&
    Boolean(getRetailGiftCardFeedbackUrl())
  );
}

async function readFreshRetailQuote(productId: string) {
  const product = getGiftCardPreviewCatalog().find(
    (card) => card.id === productId
  );
  if (
    !product ||
    !(await readRetailPetrockOffer(productId, product.usdCents))
  ) {
    throw new Error('Petrock price or availability could not be verified.');
  }
  const quote = await issueAuthenticatedGiftCardQuote(
    { cardId: productId },
    undefined,
    true
  );
  return { ...quote, supplierUsdCents: product.usdCents };
}

export async function issueRetailWalletQuote(productId: string) {
  const { proof, totalKobo, expiresAt } = await readFreshRetailQuote(productId);
  return { totalKobo, expiresAt, token: JSON.stringify(proof) };
}

async function findRetailOrder(orderId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc('read_customer_gift_card_order', { p_id: orderId })
    .maybeSingle();
  if (error) throw new Error('Gift card payment could not be confirmed');
  if (!data) return null;
  const order = z
    .object({ status: z.enum(['processing', 'fulfilled', 'refunded']) })
    .safeParse(data);
  if (!order.success)
    throw new Error('Gift card payment could not be confirmed');
  return { order_id: orderId, order_status: order.data.status };
}

export async function confirmRetailWalletQuote(input: {
  token: FormDataEntryValue | null;
  productId: string;
  userId: string;
}) {
  if (typeof input.token !== 'string' || input.token.length > 1800) {
    throw new Error('Please request a fresh price before confirming.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.token);
  } catch {
    throw new Error('Please request a fresh price before confirming.');
  }
  const quote = verifyRetailWalletQuote(parsed);
  if (
    !quote ||
    quote.userId !== input.userId ||
    quote.cardId !== input.productId
  ) {
    throw new Error('Please request a fresh price before confirming.');
  }
  const existing = await findRetailOrder(quote.id);
  if (existing) return existing;
  const expired = 'The price expired. Get a fresh quote.';
  if (quote.expiresAt <= Date.now()) throw new Error(expired);
  const fresh = await readFreshRetailQuote(input.productId);
  if (quote.expiresAt <= Date.now()) throw new Error(expired);
  if (
    fresh.totalKobo !== quote.totalKobo ||
    fresh.supplierUsdCents !== quote.supplierUsdCents
  ) {
    throw new Error('Price changed. No wallet debit was made.');
  }
  // Debit with the ORIGINAL order ID. Replays of this confirmation cannot
  // debit again even when the quote displayed to the buyer was refreshed.
  return confirmAuthenticatedGiftCardQuote(quote.proof, true);
}
