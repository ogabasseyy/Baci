import 'server-only';

import { getZeptoMailFromDomain, getZeptoMailToken } from '@/env';
import { isValidEmail } from '@/lib/zeptomail-email-address';
import {
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE,
  zeptoMailRequest,
} from '@/lib/zeptomail-transport';
import type { createGiftCardWorkerStore } from './petrock-worker-store';
import { readGiftCardVoucher } from './voucher-evidence';

type VoucherEmailStore = Pick<
  ReturnType<typeof createGiftCardWorkerStore>,
  'claimVoucherEmail' | 'finishVoucherEmail'
>;

export async function sendGiftCardVoucherEmail(
  id: string,
  store: VoucherEmailStore,
  evidenceKey: string
) {
  const token = getZeptoMailToken();
  const fromDomain = getZeptoMailFromDomain();
  if (!token || !fromDomain)
    throw new Error('Voucher email configuration is unavailable');

  const order = await store.claimVoucherEmail(id);
  if (!order) return;

  const voucher = readGiftCardVoucher(order.sealed_replay, id, evidenceKey);
  if (!voucher || !isValidEmail(order.recipient)) {
    await store.finishVoucherEmail(id, 'needs_review');
    return;
  }

  const url = `https://ogabassey.com/gift-cards/orders/${id}`;
  try {
    await zeptoMailRequest(
      'email',
      {
        from: { address: `orders@${fromDomain}`, name: 'Ogabassey Orders' },
        to: [{ email_address: { address: order.recipient } }],
        subject: 'Your Ogabassey gift card is ready',
        textbody: `Your gift card code is ${voucher}. View your order: ${url}`,
        client_reference: `gift-card-voucher:${id}`,
      },
      token
    );
  } catch (error) {
    const notSent =
      error instanceof Error &&
      'code' in error &&
      error.code === ZEPTOMAIL_REQUEST_NOT_SENT_CODE;
    await store.finishVoucherEmail(id, notSent ? 'pending' : 'needs_review');
    throw new Error('Voucher email dispatch could not be confirmed');
  }
  await store.finishVoucherEmail(id, 'sent');
}
