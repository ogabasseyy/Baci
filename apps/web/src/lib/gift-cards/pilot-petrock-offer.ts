import 'server-only';

import { z } from 'zod';
import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import { getPilotGiftCardOffer } from './get-pilot-gift-card-offer';

function toUsdCents(amount: string | number, allowFractionalCents = false) {
  const match = /^(\d{1,6})(?:\.(\d{1,2})(\d*))?$/.exec(String(amount));
  if (!match || (!allowFractionalCents && /[1-9]/.test(match[3] ?? ''))) {
    return null;
  }
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

const productResponse = z.object({
  data: z.object({
    currency: z.literal('USD'),
    product: z.object({
      name: z.string(),
      price: z
        .union([z.number(), z.string()])
        .transform((amount) => toUsdCents(amount)),
      fields: z.tuple([z.object({ name: z.literal('Quantity') })]),
    }),
  }),
});

export async function readPilotPetrockOffer(
  productId: string,
  baseUrl = process.env.PETROCK_API_BASE_URL,
  token = process.env.PETROCK_API_TOKEN
) {
  const offer = getPilotGiftCardOffer(productId);
  if (!baseUrl || !token || !offer) return false;
  try {
    const url = new URL(baseUrl);
    if (
      url.protocol !== 'https:' ||
      !/(^|\.)petrock\.biz$/.test(url.hostname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return false;
    const base = url.href.replace(/\/+$/, '');
    const client = createPetrockClient({ baseUrl: base, token });
    const [product, account] = await Promise.all([
      fetch(`${base}/products?product_id=${encodeURIComponent(productId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      }),
      client.getAccount(),
    ]);
    if (!product.ok || !account.ok || account.data.currency !== 'USD')
      return false;
    const parsed = productResponse.safeParse(await product.json());
    const balanceCents = toUsdCents(account.data.balance, true);
    return (
      parsed.success &&
      parsed.data.data.product.name ===
        `PlayStation Gift Card [PSN] USA $${offer.denomination}` &&
      parsed.data.data.product.price === offer.usdCents &&
      balanceCents !== null &&
      balanceCents >= offer.usdCents
    );
  } catch {
    return false;
  }
}
