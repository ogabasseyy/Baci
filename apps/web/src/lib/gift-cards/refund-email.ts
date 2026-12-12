import 'server-only';

import { getZeptoMailFromDomain, getZeptoMailToken } from '@/env';
import { isValidEmail } from '@/lib/zeptomail-email-address';
import {
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE,
  zeptoMailRequest,
} from '@/lib/zeptomail-transport';
import type { createGiftCardWorkerStore } from './petrock-worker-store';

type RefundEmailStore = Pick<
  ReturnType<typeof createGiftCardWorkerStore>,
  'claimRefundEmail' | 'finishRefundEmail'
>;

export async function sendGiftCardRefundEmail(
  id: string,
  store: RefundEmailStore
) {
  const token = getZeptoMailToken();
  const fromDomain = getZeptoMailFromDomain();
  if (!token || !fromDomain)
    throw new Error('Refund email configuration is unavailable');
  const order = await store.claimRefundEmail(id);
  if (!order) return;

  const amountKobo = Number(order.amount_kobo);
  if (
    !isValidEmail(order.recipient) ||
    !Number.isSafeInteger(amountKobo) ||
    amountKobo <= 0
  ) {
    await store.finishRefundEmail(id, 'needs_review');
    return;
  }
  const amount = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
  }).format(amountKobo / 100);
  const url = `https://ogabassey.com/gift-cards/orders/${id}`;
  try {
    await zeptoMailRequest(
      'email',
      {
        from: { address: `orders@${fromDomain}`, name: 'Ogabassey Orders' },
        to: [{ email_address: { address: order.recipient } }],
        subject: 'Your Ogabassey gift card order was refunded',
        textbody: `We couldn’t complete your gift card order. ${amount} was returned to your Ogabassey wallet. View your order: ${url}`,
        client_reference: `gift-card-refund:${id}`,
      },
      token
    );
  } catch (error) {
    // Only retry when the connection never dispatched the email.
    const notSent =
      error instanceof Error &&
      'code' in error &&
      error.code === ZEPTOMAIL_REQUEST_NOT_SENT_CODE;
    await store.finishRefundEmail(id, notSent ? 'pending' : 'needs_review');
    throw new Error('Refund email dispatch could not be confirmed');
  }
  await store.finishRefundEmail(id, 'sent');
}
